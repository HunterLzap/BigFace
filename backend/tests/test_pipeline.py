from __future__ import annotations

import json
from typing import AsyncIterator

import pytest

from app.db import get_db, init_db
from app.engines.cascaded import (
    CascadedEngine,
    build_windowed_messages,
    pop_complete_sentences,
)
from app.levels import LANGUAGES, build_system_prompt
from app.providers.base import ASRProvider, LLMChunk, LLMProvider, TTSProvider, TokenUsage
from app.services.drill import get_drills_for_language, score_drill_answer
from app.services.review import generate_or_get_review
from app.services.stats import get_summary_stats, get_token_usage_stats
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

