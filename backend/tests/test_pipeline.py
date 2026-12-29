from __future__ import annotations

import asyncio
import json
from typing import AsyncIterator

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import BASE_CONFIG, RuntimeConfig
from app.db import get_db, init_db, record_api_log
from app.engines.cascaded import (
    CascadedEngine,
    build_windowed_messages,
    pop_complete_sentences,
)
from app.levels import LANGUAGES, build_system_prompt
from app.providers import ResilientLLM, build_chat_llm_provider, build_review_llm_provider
from app.providers import llm_openai
from app.providers.base import ASRProvider, LLMChunk, LLMProvider, TTSProvider, TokenUsage
from app.routers import admin, auth, call_ws, drills, home, sessions
from app.services import hint, quota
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
    app.include_router(admin.router)
    app.include_router(auth.router)
    app.include_router(home.router)
    app.include_router(drills.router)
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
    assert guest['quota'] is None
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
    monkeypatch.setattr(BASE_CONFIG, "default_daily_turn_limit", 5)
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
            ws.send_bytes(b"x" * (5 * 1024 * 1024 + 1))
            assert ws.receive_json() == {"type": "error", "message": "单次录音过长，请分段发言"}
            assert ws.receive_json()["state"] == "idle"
            ws.send_json({"type": "text_commit", "text": "再试一次"})
            blocked = ws.receive_json()
            assert blocked["type"] == "quota_exceeded" and blocked["quota"]["used_today"] == 5
            assert ws.receive_json()["state"] == "idle"
            ws.send_json({"type": "end_call"})
            assert ws.receive_json()["type"] == "call_ended"
            denied = client.post("/api/sessions", json={"mode": "exam"})
            assert denied.status_code == 429 and denied.json()["detail"]["code"] == "QUOTA_EXCEEDED"
        detail = client.get(f"/api/sessions/{sid}").json()
        assert detail["session"]["scenario_title"] == "量子纠缠"


async def test_storage_migration_pragmas_and_retention(tmp_path):
    path = str(tmp_path / "old.db")
    conn = await get_db(path)
    try:
        for name, value in [("busy_timeout", 5000), ("foreign_keys", 1)]:
            assert (await conn.execute_fetchall(f"PRAGMA {name}"))[0][0] == value
        await conn.executescript("""
            CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT, password_hash TEXT, created_at TEXT);
            INSERT INTO users VALUES ('old','legacy','hash','2020-01-01');
        """)
        await conn.close()
        await init_db(path)
        conn = await get_db(path)
        assert (await conn.execute_fetchall("PRAGMA journal_mode"))[0][0] == "wal"
        await conn.executescript("""
            INSERT INTO api_logs(kind,model,status) VALUES ('llm','recent','ok');
            WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 10198)
            INSERT INTO api_logs(kind,model,status,created_at) SELECT 'llm','old','ok','2020-01-01' FROM n;
        """)
        await record_api_log("llm", "new", "ok", db_path=path)
        assert (await conn.execute_fetchall("SELECT COUNT(*) FROM api_logs"))[0][0] == 10001
        await record_api_log("llm", "new", "ok", db_path=path)
        await init_db(path)
        assert (await conn.execute_fetchall("SELECT COUNT(*) FROM api_logs"))[0][0] == 10001
        assert tuple((await conn.execute_fetchall("SELECT username,status,daily_turn_limit,last_active_at FROM users"))[0]) == (
            "legacy", "active", None, None)
        indexes = {r[0] for r in await conn.execute_fetchall("SELECT name FROM sqlite_master WHERE type='index'")}
        assert {"idx_sessions_user", "idx_drill_mistakes_user", "idx_user_sessions_user",
                "idx_api_logs_kind_created"} <= indexes
    finally:
        await conn.close()


def test_config_limits_and_review_provider(monkeypatch):
    monkeypatch.setenv("LLM_MAX_CONCURRENCY", "invalid")
    monkeypatch.setenv("DEFAULT_DAILY_TURN_LIMIT", "-3")
    monkeypatch.setenv("AD_DAILY_MAX_VIEWS", "90")
    monkeypatch.setenv("AD_REWARD_TURNS", "0")
    cfg = RuntimeConfig.from_env()
    assert (cfg.llm_max_concurrency, cfg.default_daily_turn_limit, cfg.ad_daily_max_views, cfg.ad_reward_turns) == (10, 0, 50, 1)
    cfg = RuntimeConfig().with_overrides({"llm_max_concurrency": "200", "default_daily_turn_limit": "10001",
                                          "ad_reward_turns": "999", "ad_daily_max_views": "-1"})
    assert (cfg.llm_max_concurrency, cfg.default_daily_turn_limit, cfg.ad_reward_turns, cfg.ad_daily_max_views) == (100, 10000, 200, 0)
    assert build_chat_llm_provider(cfg).fallback is None
    assert isinstance(build_review_llm_provider(cfg), ResilientLLM)
    cfg.review_llm_model = "review"
    assert build_review_llm_provider(cfg).model == "review"


async def test_admin_llm_target_credentials(wechat_client, monkeypatch):
    monkeypatch.setattr(BASE_CONFIG, "admin_password", "")
    monkeypatch.setattr(BASE_CONFIG, "llm_api_key", "primary-key")
    monkeypatch.setattr(BASE_CONFIG, "fallback_llm_api_key", "")
    url = "/api/admin/test/llm"
    settings = {"fallback_llm_base_url": "https://backup.example/v1", "fallback_llm_model": "alt"}
    await wechat_client.put("/api/admin/settings", json=settings)
    calls = []

    def exchange(request):
        calls.append((request.url.host, request.headers["Authorization"], json.loads(request.content)["model"]))
        return httpx.Response(200, json={"choices": [{"message": {"content": "OK"}}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(exchange)) as upstream:
        monkeypatch.setattr(llm_openai, "get_http_client", lambda: upstream)
        payload = {"target": "fallback", "api_key": ""}
        denied = await wechat_client.post(url, json=payload)
        assert denied.status_code == 400 and denied.json() == {"detail": "请填写备用模型的接口地址、模型与 API Key"}
        assert (await wechat_client.post(url, json={"target": "unknown"})).status_code == 422
        assert not calls
        await wechat_client.put("/api/admin/settings", json={"fallback_llm_api_key": "backup-key"})
        assert (await wechat_client.post(url, json=payload)).status_code == 200
        assert calls == [("backup.example", "Bearer backup-key", "alt")]
        assert (await wechat_client.post(url, json={})).status_code == 200
        assert calls[-1][1] == "Bearer primary-key"


async def test_drill_audio_size_limit(wechat_client, monkeypatch):
    await wechat_client.post("/api/auth/wechat", json={"code": "one"})
    monkeypatch.setattr(drills, "build_asr_provider", lambda cfg: FakeASR())
    data = {"question_id": next(iter(drills.DRILL_BY_ID))}
    audio = b"x" * (5 * 1024 * 1024)
    url = "/api/drills/score-audio"
    oversized = await wechat_client.post(url, data=data, files={"file": ("clip.webm", audio + b"x")})
    assert oversized.status_code == 413 and oversized.json() == {"detail": "单次录音过长，请控制在 5MB 以内"}
    assert (await wechat_client.post(url, data=data, files={"file": ("clip.webm", audio)})).status_code == 200


async def test_upstream_fallback_metrics_and_no_replay(wechat_client, monkeypatch):
    cfg = RuntimeConfig(llm_api_key="primary", fallback_llm_base_url="https://backup.example/v1",
                        fallback_llm_api_key="backup", fallback_llm_model="backup")
    llm = build_chat_llm_provider(cfg)
    calls = []

    def exchange(request):
        body = json.loads(request.content)
        calls.append(body["model"])
        if body["model"] != "backup":
            return httpx.Response(429 if body["stream"] else 503)
        if body["stream"]:
            return httpx.Response(200, text='data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n')
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(exchange)) as upstream:
        monkeypatch.setattr(llm_openai, "get_http_client", lambda: upstream)
        assert [c.delta async for c in llm.stream_chat([])] == ["hello"]
        assert (await llm.complete([], json_mode=True))[0] == "ok"
    assert calls == [cfg.llm_model, "backup"] * 2
    monkeypatch.setattr(BASE_CONFIG, "admin_password", "")
    data = (await wechat_client.get("/api/admin/settings")).json()["dashboard"]["upstream_today"]
    assert data == {"llm_total": 4, "llm_ok": 2, "llm_error": 2, "llm_fallback": 2,
                    "llm_rate_limited": 1, "llm_success_rate": 50, "llm_avg_latency_ms": data["llm_avg_latency_ms"]}

    class Broken(FakeLLM):
        async def stream_chat(self, *args, **kwargs):
            yield LLMChunk(usage=TokenUsage())
            for token in self.stream_tokens:
                yield LLMChunk(delta=token)
            raise httpx.ReadTimeout("timeout")

        async def complete(self, *args, **kwargs):
            raise RuntimeError("unavailable")

    primary = Broken()
    llm = ResilientLLM(primary, FakeLLM(["backup"], "backup"), 1)
    assert [c.delta async for c in llm.stream_chat([])] == ["backup", ""]
    assert (await llm.complete([]))[0] == "backup"
    primary.stream_tokens = ["partial"]
    seen = []
    with pytest.raises(httpx.ReadTimeout):
        async for item in llm.stream_chat([]):
            seen.append(item.delta)
    assert seen == ["", "partial"]


async def test_global_concurrency_resize_and_timeout(monkeypatch):
    started, release = asyncio.Event(), asyncio.Event()

    class Waiting(FakeLLM):
        async def complete(self, *args, **kwargs):
            started.set()
            await release.wait()
            return "done", TokenUsage()

    task = asyncio.create_task(ResilientLLM(Waiting(), None, 1).complete([]))
    await started.wait()
    other = ResilientLLM(FakeLLM(complete_reply="ok"), None, 1)
    timeout = asyncio.timeout
    with monkeypatch.context() as patch:
        patch.setattr(asyncio, "timeout", lambda seconds: timeout(0.01))
        with pytest.raises(RuntimeError, match="当前练习人数较多"):
            await other.complete([])
    other.max_concurrency = 2
    assert (await other.complete([]))[0] == "ok"
    release.set()
    await task
    other.max_concurrency = 1
    assert (await other.complete([]))[0] == "ok"


async def test_ad_claim_ownership_expiry_and_concurrent_cap(wechat_client, monkeypatch):
    client = wechat_client
    prepare, claim = "/api/quota/ad/prepare", "/api/quota/ad/claim"
    assert (await client.post(prepare)).status_code == 401
    assert (await client.post(claim, json={"ticket": "fake"})).status_code == 401
    monkeypatch.setattr(BASE_CONFIG, "ad_unit_id", "")
    first = (await client.post("/api/auth/wechat", json={"code": "one"})).json()
    assert (await client.post(prepare)).status_code == 400
    monkeypatch.setattr(BASE_CONFIG, "ad_unit_id", "ad-id")
    monkeypatch.setattr(BASE_CONFIG, "ad_daily_max_views", 2)
    monkeypatch.setattr(BASE_CONFIG, "ad_reward_turns", 15)
    monkeypatch.setattr(BASE_CONFIG, "default_daily_turn_limit", 30)
    old = (await client.post(prepare)).json()["ticket"]
    assert (await client.post(claim, json={"ticket": old})).json()["detail"] == "请完整观看广告后再领取"
    ticket = (await client.post(prepare)).json()["ticket"]
    monkeypatch.setattr(quota, "AD_MIN_WAIT_SECONDS", 0)
    assert (await client.post(claim, json={"ticket": old})).status_code == 400
    await client.post("/api/auth/wechat", json={"code": "other"})
    assert (await client.post(claim, json={"ticket": ticket})).status_code == 400
    other = (await client.post(prepare)).json()["ticket"]
    client.headers["X-User-Token"] = first["token"]
    conn = await get_db()
    try:
        assert await conn.execute_fetchall("SELECT 1 FROM ad_claim_tickets WHERE ticket=?", (ticket,))
        await conn.execute("UPDATE ad_claim_tickets SET created_at=created_at-601 WHERE ticket=?", (ticket,))
        await conn.commit()
    finally:
        await conn.close()
    assert (await client.post(claim, json={"ticket": ticket})).status_code == 400
    for _ in range(2):
        ticket = (await client.post(prepare)).json()["ticket"]
        responses = await asyncio.gather(*(client.post(claim, json={"ticket": ticket}) for _ in range(2)))
        assert sorted(r.status_code for r in responses) == [200, 400]
    assert (await client.post(claim, json={"ticket": other})).status_code == 400
    assert (await client.post(prepare)).status_code == 429
    assert (await client.get("/api/home")).json()["quota"] == {
        "used_today": 0, "base_limit": 30, "bonus_today": 30, "total_limit": 60, "remaining": 60,
        "unlimited": False, "ad_enabled": True, "ad_unit_id": "ad-id", "ad_reward_turns": 15,
        "ad_views_today": 2, "ad_daily_max_views": 2, "can_watch_ad": False,
    }


async def test_admin_settings_users_dashboard_and_disable(wechat_client, monkeypatch):
    client = wechat_client
    monkeypatch.setattr(BASE_CONFIG, "admin_password", "admin")
    users, settings = "/api/admin/users", "/api/admin/settings"
    assert (await client.get(users)).status_code == 401
    assert (await client.patch(users + "/x", json={"status": "disabled"})).status_code == 401
    client.headers["X-Admin-Password"] = "admin"
    values = dict(fallback_llm_base_url="https://backup.example", fallback_llm_model="alt",
                  llm_max_concurrency=4, default_daily_turn_limit=1, ad_unit_id="ad",
                  ad_daily_max_views=3, ad_reward_turns=9)
    response = await client.put(settings, json={**values, "fallback_llm_api_key": "secret-backup-key"})
    assert "secret-backup-key" not in response.text
    cfg = (await client.put(settings, json={"fallback_llm_api_key": ""})).json()["config"]
    assert values.items() <= cfg.items() and cfg["fallback_llm_has_key"] and cfg["fallback_llm_api_key_masked"]
    password = {"username": "Alice", "password": "12345"}
    await client.post(users, json=password)
    alice = (await client.post("/api/auth/login", json=password)).json()
    wx = (await client.post("/api/auth/wechat", json={"code": "one"})).json()
    uid = wx["user"]["id"]
    path = users + "/" + uid
    await client.get("/api/home")
    conn = await get_db()
    try:
        await conn.execute("""INSERT INTO sessions(id,user_id,language,scenario_title,level,prompt_tokens,completion_tokens)
                              VALUES ('s',?,'en','test',1,80,20)""", (uid,))
        await conn.executescript("""
            INSERT INTO turns(session_id,turn_index,role,transcript) VALUES ('s',1,'user','hi'),('s',2,'assistant','hey');
            INSERT INTO turns(session_id,turn_index,role,transcript,created_at)
            VALUES ('s',3,'user','old',datetime('now','-2 days'));
        """)
    finally:
        await conn.close()
    assert (await client.post("/api/sessions", json={})).status_code == 429
    assert (await client.patch(path, json={"daily_turn_limit": -1})).status_code == 422
    assert (await client.patch(path, json={"status": "invalid"})).status_code == 422
    assert (await client.patch(path, json={"daily_turn_limit": 0})).json()["user"]["effective_daily_limit"] == 0
    balance = (await client.get("/api/home")).json()["quota"]
    assert balance["unlimited"] and balance["remaining"] == 999999 and balance["total_limit"] == 0
    reset = (await client.patch(path, json={"reset_daily_limit": True})).json()["user"]
    assert reset["daily_turn_limit"] is None and reset["effective_daily_limit"] == 1
    assert reset["last_active_at"] and reset["turns_today"] == 1 and reset["total_tokens"] == 100
    dashboard = (await client.get(settings)).json()["dashboard"]
    assert dashboard["overview"] == dict(total_users=2, wechat_users=1, active_users_today=1, new_users_today=2,
                                         sessions_today=1, turns_today=1, tokens_today=100, ad_views_today=0)
    dates = [day["date"] for day in dashboard["daily_7d"]]
    assert len(dates) == 7 and dates == sorted(set(dates))
    assert dashboard["daily_7d"][-3]["turns"] == 1
    assert dashboard["languages"] == [dict(code="en", name=LANGUAGES["en"].name, sessions=1, turns=2)]
    assert dashboard["top_users"][0]["id"] == uid
    page = (await client.get(users, params={"page": 2, "page_size": 1})).json()
    assert page["total"] == 2 and len(page["items"]) == 1
    for account, url, body in [(wx, "/api/auth/wechat", {"code": "one"}), (alice, "/api/auth/login", password)]:
        target = users + "/" + account["user"]["id"]
        assert (await client.patch(target, json={"status": "disabled"})).json()["user"]["status"] == "disabled"
        denied = await client.post(url, json=body)
        assert denied.status_code == 403 and denied.json()["detail"] == "该账号已被停用"
        headers = {"X-User-Token": account["token"]}
        for method, endpoint, payload in [
            ("GET", "/api/sessions", None), ("GET", "/api/drills", None), ("GET", "/api/voices", None),
            ("POST", "/api/quota/ad/prepare", None), ("POST", "/api/quota/ad/claim", {"ticket": "x"}),
            ("POST", "/api/scenarios", {"title": "test"}),
        ]:
            response = await client.request(method, endpoint, headers=headers, json=payload)
            assert response.status_code == 403 and response.json() == {"detail": "该账号已被停用"}
        status = (await client.get("/api/auth/status", headers=headers)).json()
        assert status["disabled"] and not status["authenticated"] and status["user"] is None
        assert (await client.get("/api/home", headers=headers)).json()["guest"]
        app = FastAPI()
        app.include_router(call_ws.router)
        with TestClient(app) as ws_client, ws_client.websocket_connect("/ws/call/s", headers=headers) as ws:
            message = ws.receive()
            assert message["type"] == "websocket.close" and message["code"] == 4403
        await client.patch(target, json={"status": "active"})
        assert (await client.get("/api/sessions", headers=headers)).status_code == 200
    page = (await client.get(users, params=dict(q="ali", auth_type="password", status="active", page_size=150))).json()
    assert page["total"] == 1 and page["page_size"] == 100 and page["items"][0]["username"] == "Alice"


async def test_concurrent_last_turn_and_ad_recovery(wechat_client, monkeypatch):
    monkeypatch.setattr(BASE_CONFIG, "default_daily_turn_limit", 1)
    monkeypatch.setattr(BASE_CONFIG, "ad_unit_id", "unit")
    monkeypatch.setattr(BASE_CONFIG, "ad_reward_turns", 2)
    monkeypatch.setattr(BASE_CONFIG, "ad_daily_max_views", 1)
    monkeypatch.setattr(quota, "AD_MIN_WAIT_SECONDS", 0)
    client = wechat_client
    uid = (await client.post("/api/auth/wechat", json={"code": "one"})).json()["user"]["id"]
    session_ids = [(await client.post("/api/sessions", json={"mode": mode})).json()["session_id"]
                   for mode in ("practice", "exam")]
    results = await asyncio.gather(*(call_ws._save_turn(sid, 0, "user", "hello", uid, BASE_CONFIG)
                                     for sid in session_ids))
    assert results.count(None) == 1
    assert next(r for r in results if r)["remaining"] == 0
    assert (await client.post("/api/sessions", json={})).status_code == 429
    ticket = (await client.post("/api/quota/ad/prepare")).json()["ticket"]
    awarded = (await client.post("/api/quota/ad/claim", json={"ticket": ticket})).json()
    assert awarded["quota"]["remaining"] == 2 and awarded["reward_turns"] == 2
    assert (await client.post("/api/sessions", json={})).status_code == 200
    monkeypatch.setattr(BASE_CONFIG, "admin_password", "")
    dashboard = (await client.get("/api/admin/settings")).json()["dashboard"]
    assert dashboard["daily_7d"][-1]["ad_views"] == dashboard["overview"]["ad_views_today"] == 1
