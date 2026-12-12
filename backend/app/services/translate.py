from __future__ import annotations

from ..db import get_db, load_runtime_config
from ..providers import build_chat_llm_provider
from ..providers.base import LLMProvider


async def translate_turn_cached(
    session_id: str,
    turn_index: int,
    db_path: str | None = None,
    llm_override: LLMProvider | None = None,
) -> str:
    """
    On-demand Chinese translation for a single assistant turn.
    Strictly cached in turns.translation_zh so repeat taps cost 0 tokens.
    """
    conn = await get_db(db_path)
    try:
        cur = await conn.execute(
            """
            SELECT id, transcript, translation_zh
            FROM turns
            WHERE session_id = ? AND turn_index = ?
            """,
            (session_id, turn_index),
        )
        row = await cur.fetchone()
        if not row:
            raise KeyError("对话句子不存在")

        if row["translation_zh"]:
            return row["translation_zh"]

        llm = llm_override or build_chat_llm_provider(await load_runtime_config(db_path))
        messages = [
            {
                "role": "system",
                "content": "Translate the following spoken foreign sentence into natural, concise Simplified Chinese. Output ONLY the translation.",
            },
            {"role": "user", "content": row["transcript"]},
        ]
        zh, usage = await llm.complete(messages, temperature=0.1, max_tokens=200, json_mode=False)

        await conn.execute(
            "UPDATE turns SET translation_zh = ? WHERE id = ?",
            (zh, row["id"]),
        )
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
        return zh
    finally:
        await conn.close()
