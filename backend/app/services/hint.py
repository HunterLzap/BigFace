from __future__ import annotations

import json
from typing import Any

from ..db import get_db, load_runtime_config
from ..levels import LANGUAGES, LEVELS
from ..providers import build_chat_llm_provider
from ..providers.base import LLMProvider

# In-memory cache keyed by (session_id, turn_index) so repeated hint taps cost 0 tokens
_HINT_CACHE: dict[tuple[str, int], list[dict[str, str]]] = {}
_HINT_CACHE_MAX = 256


def _parse_hints(raw: str) -> list[dict[str, str]]:
    text = raw.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if len(lines) >= 3:
            text = "\n".join(lines[1:-1]).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]
    data = json.loads(text)
    hints = data.get("hints") or []
    cleaned: list[dict[str, str]] = []
    for item in hints[:2]:
        t = (item.get("text") or "").strip()
        z = (item.get("zh") or "").strip()
        if t:
            cleaned.append({"text": t, "zh": z})
    return cleaned


async def get_reply_hints_cached(
    session_id: str,
    turn_index: int,
    db_path: str | None = None,
    llm_override: LLMProvider | None = None,
) -> list[dict[str, str]]:
    """Generate 2 concise level-appropriate reply hints for an assistant turn (cached per turn)."""
    cache_key = (session_id, turn_index)
    if cache_key in _HINT_CACHE:
        return _HINT_CACHE[cache_key]

    conn = await get_db(db_path)
    try:
        scur = await conn.execute(
            "SELECT language, level, mode FROM sessions WHERE id = ?",
            (session_id,),
        )
        session = await scur.fetchone()
        if not session:
            raise KeyError("会话不存在")
        if session["mode"] == "exam":
            raise RuntimeError("考核模式下不支持提示")

        tcur = await conn.execute(
            "SELECT transcript FROM turns WHERE session_id = ? AND turn_index = ?",
            (session_id, turn_index),
        )
        turn = await tcur.fetchone()
        if not turn:
            raise KeyError("对话句子不存在")

        lang = LANGUAGES.get(session["language"], LANGUAGES["en"])
        lvl = LEVELS.get(int(session["level"]), LEVELS[1])

        llm = llm_override or build_chat_llm_provider(await load_runtime_config(db_path))
        messages = [
            {
                "role": "system",
                "content": (
                    f"Give 2 short, natural spoken {lang.native_name} reply options for a Level L{lvl.level} ({lvl.cefr}) learner "
                    "who is stuck replying to the partner's sentence.\n"
                    'Output ONLY valid JSON: {"hints": [{"text": "target language reply", "zh": "简短中文意思"}]}\n'
                    "Keep each reply concise (1 short sentence) and easy to speak aloud."
                ),
            },
            {"role": "user", "content": f"Partner just said: {turn['transcript']}"},
        ]
        raw, usage = await llm.complete(messages, temperature=0.5, max_tokens=240, json_mode=True)
        try:
            hints = _parse_hints(raw)
        except Exception:
            hints = []

        await conn.execute(
            """
            UPDATE sessions
            SET prompt_tokens = prompt_tokens + ?,
                cached_tokens = cached_tokens + ?,
                completion_tokens = completion_tokens + ?
            WHERE id = ?
            """,
            (usage.prompt_tokens, usage.cached_tokens, usage.completion_tokens, session_id),
        )
        await conn.commit()
    finally:
        await conn.close()

    if hints:
        if len(_HINT_CACHE) >= _HINT_CACHE_MAX:
            _HINT_CACHE.pop(next(iter(_HINT_CACHE)))
        _HINT_CACHE[cache_key] = hints
    return hints
