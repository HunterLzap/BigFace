from __future__ import annotations

import json
from typing import AsyncIterator

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import BASE_CONFIG
from app.db import get_db, init_db
from app.engines.cascaded import (
    CascadedEngine,
    build_windowed_messages,
    pop_complete_sentences,
)
from app.levels import LANGUAGES, build_system_prompt
from app.providers.base import ASRProvider, LLMChunk, LLMProvider, TTSProvider, TokenUsage
from app.routers import admin, auth, call_ws, home, sessions
from app.services import hint
from app.services.drill import get_drills_for_language, score_drill_answer
from app.services.review import generate_or_get_review
from app.services.stats import get_summary_stats, get_token_usage_stats
from app.services.topic_bank import format_topic_for_roleplay, is_random_topic_request, pick_topic
from app.services.translate import translate_turn_cached


class FakeASR(ASRProvider):
    async def transcribe(self, audio_bytes: bytes, mime_type: str, language: str | None = None) -> str:
        return "I want a cup of 拿铁 please."


class FakeLLM(LLMProvider):
    def __init__(self, stream_tokens: list[str] | None = None, complete_reply: str = "") -> None:
        self.stream_tokens = stream_tokens or []
        self.complete_reply = complete_reply
        self.complete_calls = 0

    async def stream_chat(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.7,
        max_tokens: int = 240,
    ) -> AsyncIterator[LLMChunk]:
        for tok in self.stream_tokens:
            yield LLMChunk(delta=tok)
        yield LLMChunk(
            delta="",
            usage=TokenUsage(prompt_tokens=100, cached_tokens=80, completion_tokens=20),
        )

    async def complete(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.3,
        max_tokens: int = 1200,
        json_mode: bool = False,
    ) -> tuple[str, TokenUsage]:
        self.complete_calls += 1
        return self.complete_reply, TokenUsage(prompt_tokens=200, cached_tokens=100, completion_tokens=50)


class FakeTTS(TTSProvider):
    def __init__(self) -> None:
        self.calls: list[str] = []

    async def synthesize(
        self,
        text: str,
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> bytes:
        self.calls.append(text)
        return f"AUDIO:{text}".encode("utf-8")


def test_sentence_splitter_english_and_cjk():
    s1, rem1 = pop_complete_sentences("Hi! That sounds really wonderful. What do you")
    assert s1 == ["Hi! That sounds really wonderful."]
    assert rem1 == " What do you"

    s2, rem2 = pop_complete_sentences("これはとても美味しいですね！次はどこへ行きますか？待って")
    assert len(s2) == 2
    assert rem2 == "待って"


def test_prompt_cache_static_prefix_and_sliding_window():
    p1 = build_system_prompt("en", 3, "Coffee shop roleplay", mode="practice")
    p2 = build_system_prompt("en", 3, "Coffee shop roleplay", mode="practice")
    assert p1 == p2  # Strictly deterministic for Prompt Cache

    # 20 pairs = 40 messages; sliding window max_turns=16 should keep 32 history + 1 system + 1 user = 34
    history = []
    for i in range(20):
        history.append({"role": "user", "content": f"u{i}"})
        history.append({"role": "assistant", "content": f"a{i}"})
    msgs = build_windowed_messages(p1, history, "latest", max_turns=16)
    assert len(msgs) == 34
    assert msgs[0] == {"role": "system", "content": p1}
    assert msgs[1]["content"] == "u4"
    assert msgs[-1] == {"role": "user", "content": "latest"}


@pytest.mark.asyncio
async def test_cascaded_engine_ordered_streaming_and_opening_cache():
    llm = FakeLLM(
        stream_tokens=[
            "Sure thing! ",
            "A hot latte coming right up. ",
            "Would you like oat milk with that?",
        ]
    )
    tts = FakeTTS()
    engine = CascadedEngine(asr=FakeASR(), llm=llm, tts=tts)

    # Opening cache hits on second call
    a1 = await engine.synthesize_opening("Welcome in!", "en", 1)
    a2 = await engine.synthesize_opening("Welcome in!", "en", 1)
    assert a1 == a2
    assert len(tts.calls) == 1

    # Audio turn preserves FIFO sentence audio ordering
    events = []
    async for ev in engine.process_user_audio(b"fakewav", "audio/wav", "sys", [], "en", 1):
        events.append(ev)

    audio_chunks = [e.audio.decode("utf-8") for e in events if e.kind == "audio_chunk"]
    assert len(audio_chunks) >= 2
    assert "hot latte" in audio_chunks[0]
    assert "oat milk" in audio_chunks[-1]
    done = [e for e in events if e.kind == "turn_done"][0]
    assert done.usage.cached_tokens == 80


@pytest.mark.asyncio
async def test_review_exam_translate_cache_and_stats(tmp_path):
    db_file = str(tmp_path / "test.db")
    await init_db(db_file)

    # Seed a practice session with 5 user turns -> should light up 1 progress slot
    conn = await get_db(db_file)
    try:
        await conn.execute(
            """
            INSERT INTO sessions (id, scenario_title, language, level, mode, status)
            VALUES ('s1', '自由聊', 'en', 1, 'practice', 'ended')
            """
        )
        for i in range(5):
            await conn.execute(
                "INSERT INTO turns (session_id, turn_index, role, transcript) VALUES ('s1', ?, 'user', ?)",
                (i * 2, f"I go to store yesterday {i}"),
            )
            await conn.execute(
                "INSERT INTO turns (session_id, turn_index, role, transcript) VALUES ('s1', ?, 'assistant', ?)",
                (i * 2 + 1, f"Oh nice, what did you buy {i}?"),
            )
        await conn.commit()
    finally:
        await conn.close()

    review_json = json.dumps(
        {
            "summary_zh": "表达清晰，注意过去时态。",
            "highlights": [
                {
                    "turn_index": 0,
                    "original": "I go to store yesterday 0",
                    "better": "I went to the store yesterday.",
                    "reason_zh": "描述昨天需用过去时 went。",
                }
            ],
        },
        ensure_ascii=False,
    )
    fake_review_llm = FakeLLM(complete_reply=review_json)

    # First call invokes LLM; second call MUST hit SQLite cache (0 extra LLM calls)
    r1 = await generate_or_get_review("s1", db_path=db_file, llm_override=fake_review_llm)
    r2 = await generate_or_get_review("s1", db_path=db_file, llm_override=fake_review_llm)
    assert r1 == r2
    assert fake_review_llm.complete_calls == 1

    # On-demand translation cache
    fake_trans_llm = FakeLLM(complete_reply="哦太棒了，你买了什么？")
    t1 = await translate_turn_cached("s1", 1, db_path=db_file, llm_override=fake_trans_llm)
    t2 = await translate_turn_cached("s1", 1, db_path=db_file, llm_override=fake_trans_llm)
    assert t1 == t2 == "哦太棒了，你买了什么？"
    assert fake_trans_llm.complete_calls == 1

    # Check single-source-of-truth stats & token cache hit rate
    stats = await get_summary_stats(db_file)
    assert stats["today_sentences"] == 5
    assert stats["streak_days"] >= 1
    assert stats["learned_sentences"] == 1

    usage = await get_token_usage_stats(db_file)
    assert usage["prompt_tokens"] == 400
    assert usage["cached_tokens"] == 200
    assert usage["cache_hit_rate"] == 50.0

    # Verify practice lit up 1 slot on L1 for default user
    conn = await get_db(db_file)
    try:
        row = await (await conn.execute("SELECT current_level, completed_slots FROM user_progress WHERE user_id='default' AND language='en'")).fetchone()
        assert row["current_level"] == 1
        assert row["completed_slots"] == 1

        # Seed a Level 2 jump exam session -> passing should jump directly to L3 with 0 slots
        await conn.execute(
            """
            INSERT INTO sessions (id, user_id, scenario_title, language, level, mode, status)
            VALUES ('exam2', 'default', 'L2 晋级考核', 'en', 2, 'exam', 'ended')
            """
        )
        for i in range(3):
            await conn.execute(
                "INSERT INTO turns (session_id, turn_index, role, transcript) VALUES ('exam2', ?, 'user', ?)",
                (i, f"Detailed answer {i}"),
            )
        await conn.commit()
    finally:
        await conn.close()

    exam_llm = FakeLLM(
        complete_reply=json.dumps(
            {
                "summary_zh": "发挥稳定。",
                "highlights": [],
                "exam": {
                    "passed": True,
                    "overall_score": 84,
                    "dimensions": {"comprehension": 85, "fluency": 82, "accuracy": 84, "expression": 85},
                    "verdict_zh": "达到 L2 标准，晋级 L3！",
                },
            },
            ensure_ascii=False,
        )
    )
    exam_res = await generate_or_get_review("exam2", db_path=db_file, llm_override=exam_llm)
    assert exam_res["exam"]["passed"] is True

    conn = await get_db(db_file)
    try:
        row = await (await conn.execute("SELECT current_level, completed_slots FROM user_progress WHERE user_id='default' AND language='en'")).fetchone()
        assert row["current_level"] == 3
        assert row["completed_slots"] == 0
    finally:
        await conn.close()

    # Verify another user ('u-partner') has strictly isolated 0 stats & L1 progress
    partner_stats = await get_summary_stats(db_file, user_id="u-partner")
    assert partner_stats["today_sentences"] == 0
    assert partner_stats["learned_sentences"] == 0


def test_ten_languages_and_zero_token_drill_scoring():
    assert len(LANGUAGES) == 10
    for code in LANGUAGES:
        drills = get_drills_for_language(code, level=1)
        assert len(drills) == 3

    # High match English answer -> passes with high score, 0 LLM calls
    good_en = score_drill_answer("en-1", "I would like a hot latte, please.")
    assert good_en["passed"] is True
    assert good_en["score"] >= 75

    # Japanese match
    good_ja = score_drill_answer("ja-1", "コーヒーを一つください。")
    assert good_ja["passed"] is True
    assert good_ja["score"] >= 85

    # Empty answer -> 0 score
    empty = score_drill_answer("en-1", "   ")
    assert empty["score"] == 0
    assert empty["passed"] is False


async def test_admin_user_sources_and_deletion(tmp_path, monkeypatch):
    monkeypatch.setattr(BASE_CONFIG, "db_path", str(tmp_path / "admin.db"))
    monkeypatch.setattr(BASE_CONFIG, "admin_password", "test-admin")
    await init_db()
    app = FastAPI()
    app.include_router(admin.router)
    conn = await get_db()
    try:
        await conn.executescript("""
            INSERT INTO users (id, username, password_hash, wechat_openid, created_at) VALUES
                ('web', 'Alice', 'hash', NULL, '2026-01-01'),
                ('wx', 'Bob', '!wechat', 'private-wx-id', '2026-01-02');
            INSERT INTO scenarios (id, title, language, system_prompt, is_preset, user_id)
                VALUES ('shared', 'Shared', 'en', 'Hello', 1, 'wx');
            INSERT INTO scenarios (id, title, language, system_prompt, user_id)
                SELECT id, username, 'en', 'Hello', id FROM users;
            INSERT INTO sessions (id, scenario_id, scenario_title, language, level, user_id)
                SELECT id, id, username, 'en', 1, id FROM users;
            INSERT INTO turns (session_id, turn_index, role, transcript)
                SELECT id, 1, 'user', 'Hi' FROM sessions;
            INSERT INTO turns (session_id, turn_index, role, transcript)
                VALUES ('wx', 2, 'assistant', 'Hello'), ('wx', 3, 'user', 'Bye');
            INSERT INTO drill_mistakes (user_id, question_id, language, level, original, better, reason_zh)
                SELECT id, 'q', 'en', 1, 'a', 'b', 'c' FROM users;
            INSERT INTO user_sessions (token, user_id) SELECT id, id FROM users;
            INSERT INTO user_progress (user_id, language) SELECT id, 'en' FROM users;
        """)
        headers = {"X-Admin-Password": "test-admin"}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test", headers=headers) as client:
            response = await client.get("/api/admin/settings")
            assert response.status_code == 200
            before = response.json()
            assert [(u["id"], u["auth_type"]) for u in before["users"]] == [("wx", "wechat"), ("web", "password")]
            assert "wechat_openid" not in response.text and "private-wx-id" not in response.text
            assert (before["usage"]["sessions_count"], before["usage"]["user_turns_count"]) == (2, 3)

            response = await client.delete("/api/admin/users/wx")
            assert response.status_code == 200
            after = response.json()
            assert after["users"] == [before["users"][1]]
            assert (after["usage"]["sessions_count"], after["usage"]["user_turns_count"]) == (1, 1)

        for table, column in [
            ("users", "id"), ("sessions", "user_id"), ("turns", "session_id"),
            ("drill_mistakes", "user_id"), ("user_sessions", "user_id"), ("user_progress", "user_id"),
        ]:
            rows = await conn.execute_fetchall(f"SELECT {column} FROM {table} WHERE {column} IN ('wx', 'web')")
            assert [row[0] for row in rows] == ["web"], table
        rows = await conn.execute_fetchall("SELECT id, is_preset FROM scenarios WHERE user_id IN ('wx', 'web')")
        assert {tuple(row) for row in rows} == {("shared", 1), ("web", 0)}
    finally:
        await conn.close()


@pytest.fixture
async def wechat_client(tmp_path, monkeypatch):
    monkeypatch.setattr(BASE_CONFIG, "db_path", str(tmp_path / "wechat.db"))
    monkeypatch.setattr(BASE_CONFIG, "wechat_app_id", "test-app")
    monkeypatch.setattr(BASE_CONFIG, "wechat_app_secret", "test-secret")
    monkeypatch.setattr(BASE_CONFIG, "access_code", "")
    await init_db()
    app = FastAPI()
    app.include_router(auth.router)
    app.include_router(home.router)
    app.include_router(sessions.router)

    def exchange(request):
        assert str(request.url).split("?")[0] == "https://api.weixin.qq.com/sns/jscode2session"
        params = request.url.params
        assert params["appid"] == "test-app" and params["secret"] == "test-secret"
        assert params["grant_type"] == "authorization_code"
        code = params["js_code"]
        if code == "invalid":
            return httpx.Response(200, json={"errcode": 40029})
        if code == "missing":
            return httpx.Response(200, json={})
        return httpx.Response(200, json={"openid": "other" if code == "other" else "first"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(exchange)) as wx:
        monkeypatch.setattr(auth, "get_http_client", lambda: wx)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            yield client


async def test_wechat_account_and_session(wechat_client):
    client = wechat_client
    first = await client.post("/api/auth/wechat", json={"code": "one"})
    assert first.status_code == 200
    user = first.json()["user"]
    assert first.cookies["bigface_token"] == first.json()["token"]
    assert user["username"].startswith("wx_") and len(user["username"]) == 11
    conn = await get_db()
    try:
        cur = await conn.execute("SELECT language FROM user_progress WHERE user_id = ?", (user["id"],))
        assert {row["language"] for row in await cur.fetchall()} == set(LANGUAGES)
    finally:
        await conn.close()
    second = (await client.post("/api/auth/wechat", json={"code": "two"})).json()
    assert second["user"] == user and second["token"] != first.json()["token"]
    credentials = {"username": user["username"], "password": "!wechat"}
    assert (await client.post("/api/auth/login", json=credentials)).status_code == 401


async def test_wechat_errors(wechat_client, monkeypatch):
    for code, expected in [("invalid", 401), ("missing", 502)]:
        assert (await wechat_client.post("/api/auth/wechat", json={"code": code})).status_code == expected
    monkeypatch.setattr(BASE_CONFIG, "wechat_app_secret", "")
    response = await wechat_client.post("/api/auth/wechat", json={"code": "one"})
    assert response.status_code == 503
    assert response.json()["detail"] == "服务端尚未配置微信小程序登录凭证"


async def test_guest_home_and_wechat_isolation(wechat_client):
    client = wechat_client
    first = (await client.post("/api/auth/wechat", json={"code": "one"})).json()
    scenario = (await client.post("/api/scenarios", json={"title": "私人练习"})).json()
    conn = await get_db()
    try:
        await conn.execute("UPDATE user_progress SET current_level = 3 WHERE user_id = ?", (first["user"]["id"],))
        await conn.execute(
            "INSERT INTO sessions (id, scenario_title, language, level, user_id) VALUES ('s', 'test', 'en', 3, ?)",
            (first["user"]["id"],),
        )
        await conn.execute("INSERT INTO turns (session_id, turn_index, role, transcript) VALUES ('s', 1, 'user', 'Hi')")
        await conn.commit()
    finally:
        await conn.close()
    other = (await client.post("/api/auth/wechat", json={"code": "other"})).json()
    client.cookies.clear()
    response = await client.get("/api/home")
    assert response.status_code == 200
    guest = response.json()
    assert guest["guest"] and guest["scenarios"] == []
    assert guest["stats"] == {"streak_days": 0, "today_sentences": 0, "learned_sentences": 0}
    assert len(guest["languages"]) == 10
    assert guest["progress"]["current_level"] == 1 and not guest["progress"]["exam_ready"]
    for lang in guest["languages"]:
        assert lang["progress"] == guest["progress"]
        assert [lv["level"] for lv in lang["levels"]] == list(range(1, 7))
    assert (await client.get("/api/voices")).status_code == 401
    assert (await client.post("/api/scenarios", json={"title": "test"})).status_code == 401

    for account, owner in [(first, True), (other, False)]:
        data = (await client.get("/api/home", headers={"X-User-Token": account["token"]})).json()
        assert data["guest"] is False
        assert (scenario["id"] in {item["id"] for item in data["scenarios"]}) == owner
        assert data["progress"]["current_level"] == (3 if owner else 1)
        assert data["stats"]["today_sentences"] == int(owner)


async def test_empty_wechat_database_requires_login(wechat_client):
    status = (await wechat_client.get("/api/auth/status")).json()
    assert status["mode"] == "user"
    assert status["required"] is True
    assert status["authenticated"] is False
    assert (await wechat_client.get("/api/home")).json()["guest"] is True


async def test_home_open_and_access_code_modes(wechat_client, monkeypatch):
    monkeypatch.setattr(BASE_CONFIG, "wechat_app_id", "")
    monkeypatch.setattr(BASE_CONFIG, "wechat_app_secret", "")
    client = wechat_client
    assert (await client.get("/api/home")).json()["guest"] is False
    monkeypatch.setattr(BASE_CONFIG, "access_code", "private")
    assert (await client.get("/api/home")).json()["guest"] is True
    assert (await client.get("/api/home", headers={"X-Access-Code": "wrong"})).json()["guest"] is True
    assert (await client.get("/api/home", headers={"X-Access-Code": "private"})).json()["guest"] is False


async def test_session_owner_required_before_cached_services(wechat_client, monkeypatch):
    client = wechat_client
    owner = (await client.post("/api/auth/wechat", json={"code": "one"})).json()
    scenario = (await client.post("/api/scenarios", json={"title": "私人练习"})).json()
    payload = {"scenario_id": scenario["id"]}
    sid = (await client.post("/api/sessions", json=payload)).json()["session_id"]
    conn = await get_db()
    try:
        await conn.execute("UPDATE sessions SET review_json = '{}' WHERE id = ?", (sid,))
        await conn.execute(
            """INSERT INTO turns (session_id, turn_index, role, transcript, translation_zh)
               VALUES (?, 0, 'assistant', 'Hello', '你好')""", (sid,),
        )
        await conn.commit()
    finally:
        await conn.close()
    monkeypatch.setitem(hint._HINT_CACHE, (sid, 0), [{"text": "Hi", "zh": "你好"}])
    other = (await client.post("/api/auth/wechat", json={"code": "other"})).json()
    client.cookies.clear()
    headers = {"X-User-Token": other["token"]}
    assert (await client.post("/api/sessions", json=payload, headers=headers)).status_code == 404
    for suffix in ("review", "turns/0/translate", "turns/0/hint"):
        url = f"/api/sessions/{sid}/{suffix}"
        denied = await client.post(url, headers=headers)
        assert denied.status_code == 404 and denied.json() == {"detail": "会话不存在"}
        allowed = await client.post(url, headers={"X-User-Token": owner["token"]})
        assert allowed.status_code == 200


def test_topic_bank_real_scenarios_and_ai_opening():
    topic = pick_topic("en", 2, "我想聊聊租房")
    assert topic["language"] == "en" and topic["level"] == 2
    title, prompt, confirmation, opening = format_topic_for_roleplay(topic)
    assert title == "看房先问清" and title in confirmation and len(confirmation) <= 40
    assert topic["sample_dialogue"][0] == {"role": "ai", "text": opening}
    assert opening != topic["opening_line"]
    assert all(value in prompt for value in topic["scene_4w"].values())
    assert all(questions[0] in prompt for questions in topic["question_ladder"].values())
    assert all(item["phrase"] in prompt for item in topic["useful_phrases"][:2])
    for query in ("咖啡", "coffee", "咖啡店点单"):
        assert "咖啡店" in pick_topic("en", 1, query)["situation_zh"]
    assert "餐厅" in pick_topic("en", 1, "点餐")["situation_zh"]
    assert "退货" in pick_topic("en", 5, "退货")["title_zh"]
    assert pick_topic("ja", 1, "随便聊")["language"] == "ja"
    assert pick_topic("en", 1, "推荐一个关于拓扑量子计算的话题") is None


def test_topic_bank_selection_and_degradation(tmp_path):
    for query in ("", "随便聊", "你定", "推荐一个", "不知道", "换一个", "换个话题", "来个场景", "都可以"):
        assert is_random_topic_request(query)
    assert pick_topic("en", 1, bank_dir=tmp_path / "missing") is None
    folder = tmp_path / "level-1_sample"
    folder.mkdir()
    topics = [
        {"title_zh": "旧题", "opening_line": "Hello", "sample_dialogue": [{"role": "user", "text": "Hi"}]},
        {"title_zh": "新题", "scene_4w": {"who": "店员"}},
    ]
    path = folder / "en.jsonl"
    path.write_text("bad row\n" + "\n".join(map(json.dumps, topics)), encoding="utf-8")
    assert pick_topic("en", 1, bank_dir=tmp_path) == topics[1]
    path.unlink()
    assert pick_topic("en", 1, "随便聊", {"新题"}, tmp_path) == topics[0]
    assert pick_topic("en", 1, "", {"旧题", "新题"}, tmp_path) == topics[1]
    assert format_topic_for_roleplay(topics[0])[-1] == "Hello"
    assert format_topic_for_roleplay(topics[1])[-1] == ""


def test_roleplay_does_not_speak_learner_opening():
    topic = {
        "title_zh": "点餐",
        "opening_line": "I'd like a coffee.",
        "sample_dialogue": [{"role": "user", "text": "I'd like a coffee."}],
    }
    assert format_topic_for_roleplay(topic)[-1] == topic["opening_line"]
    topic["scene_4w"] = {"who": "barista"}
    assert format_topic_for_roleplay(topic)[-1] == ""


async def test_call_bank_reselection_and_opening(tmp_path, monkeypatch):
    monkeypatch.setattr(BASE_CONFIG, "db_path", str(tmp_path / "call.db"))
    monkeypatch.setattr(BASE_CONFIG, "access_code", "")
    await init_db()
    app = FastAPI()
    app.include_router(sessions.router)
    app.include_router(call_ws.router)
    llm = FakeLLM()
    engine = CascadedEngine(asr=FakeASR(), llm=llm, tts=FakeTTS())
    monkeypatch.setattr(call_ws, "build_voice_engine", lambda cfg: engine)

    def receive_turn(ws):
        turn_text = None
        while True:
            message = ws.receive()
            if "bytes" in message:
                continue
            event = json.loads(message["text"])
            assert event["type"] != "error", event
            if event["type"] == "turn_done":
                turn_text = event["text"]
            if event.get("state") == "idle":
                return turn_text

    with TestClient(app) as client:
        sid = client.post("/api/sessions", json={"language": "en", "level": 2}).json()["session_id"]
        with client.websocket_connect(f"/ws/call/{sid}") as ws:
            assert receive_turn(ws) == call_ws.TOPIC_ASK_OPENING_ZH
            ws.send_json({"type": "text_commit", "text": "租房"})
            assert "看房先问清" in receive_turn(ws)
            ws.send_json({"type": "text_commit", "text": "换一个"})
            confirmation = receive_turn(ws)
            assert "看房先问清" not in confirmation
            title = confirmation.split("「")[1].split("」")[0]
            expected = pick_topic("en", 2, title)["sample_dialogue"][0]["text"]
            ws.send_json({"type": "text_commit", "text": "开始吧"})
            assert receive_turn(ws) == expected
            assert llm.complete_calls == 0
            detail = client.get(f"/api/sessions/{sid}").json()
            assert detail["session"]["scenario_title"] == title
            assert detail["turns"][-1]["transcript"] == expected

            ws.send_json({"type": "switch_topic"})
            receive_turn(ws)
            llm.complete_reply = json.dumps({"topic_title": "量子纠缠", "confirm_zh": "聊量子纠缠吗？"})
            ws.send_json({"type": "text_commit", "text": "我想聊量子纠缠"})
            assert receive_turn(ws) == "聊量子纠缠吗？"
            llm.complete_reply = '{"confirmed": true}'
            llm.stream_tokens = ["How does entanglement work?"]
            ws.send_json({"type": "text_commit", "text": "好的"})
            assert receive_turn(ws) == "How does entanglement work?"
            assert llm.complete_calls == 2
        detail = client.get(f"/api/sessions/{sid}").json()
        assert detail["session"]["scenario_title"] == "量子纠缠"
