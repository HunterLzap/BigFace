from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from typing import Any

from ..db import get_db


async def get_summary_stats(db_path: str | None = None, user_id: str = "default") -> dict[str, Any]:
    """
    Single-source-of-truth stats computed directly from SQLite sessions & turns for one user:
    - streak_days: consecutive days with >= 1 spoken user turn (up to today or yesterday)
    - today_sentences: user spoken turns today
    - learned_sentences: total unique better phrasings collected in reviews + drill mistakes
    """
    conn = await get_db(db_path)
    try:
        # 1. Today's spoken sentences
        cur_today = await conn.execute(
            """
            SELECT COUNT(*) AS cnt
            FROM turns t
            JOIN sessions s ON s.id = t.session_id
            WHERE s.user_id = ? AND t.role = 'user' AND date(t.created_at, 'localtime') = date('now', 'localtime')
            """,
            (user_id,),
        )
        today_sentences = int((await cur_today.fetchone())["cnt"])

        # 2. Streak days
        cur_days = await conn.execute(
            """
            SELECT DISTINCT date(t.created_at, 'localtime') AS d
            FROM turns t
            JOIN sessions s ON s.id = t.session_id
            WHERE s.user_id = ? AND t.role = 'user'
            ORDER BY d DESC
            """,
            (user_id,),
        )
        day_rows = await cur_days.fetchall()
        active_dates = {
            datetime.strptime(r["d"], "%Y-%m-%d").date()
            for r in day_rows
            if r["d"]
        }

        today = date.today()
        streak_days = 0
        cursor_day = today if today in active_dates else (today - timedelta(days=1))
        while cursor_day in active_dates:
            streak_days += 1
            cursor_day -= timedelta(days=1)

        # 3. Learned sentences (unique 'better' expressions from reviews + drill mistakes)
        cur_reviews = await conn.execute(
            "SELECT review_json FROM sessions WHERE user_id = ? AND review_json IS NOT NULL",
            (user_id,),
        )
        seen_better: set[str] = set()
        for r in await cur_reviews.fetchall():
            try:
                data = json.loads(r["review_json"])
            except Exception:
                continue
            for h in data.get("highlights") or []:
                better = (h.get("better") or "").strip()
                if better:
                    seen_better.add(better.lower())

        cur_mistakes = await conn.execute(
            "SELECT better FROM drill_mistakes WHERE user_id = ?",
            (user_id,),
        )
        for m in await cur_mistakes.fetchall():
            better = (m["better"] or "").strip()
            if better:
                seen_better.add(better.lower())

        return {
            "streak_days": streak_days,
            "today_sentences": today_sentences,
            "learned_sentences": len(seen_better),
        }
    finally:
        await conn.close()


async def get_token_usage_stats(db_path: str | None = None) -> dict[str, Any]:
    conn = await get_db(db_path)
    try:
        cur = await conn.execute(
            """
            SELECT
                COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
                COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
                COALESCE(SUM(completion_tokens), 0) AS completion_tokens
            FROM sessions
            """
        )
        row = await cur.fetchone()
        prompt_tokens = int(row["prompt_tokens"])
        cached_tokens = int(row["cached_tokens"])
        completion_tokens = int(row["completion_tokens"])
        cache_hit_rate = round((cached_tokens / prompt_tokens) * 100, 1) if prompt_tokens > 0 else 0.0
        return {
            "prompt_tokens": prompt_tokens,
            "cached_tokens": cached_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": prompt_tokens + completion_tokens,
            "cache_hit_rate": cache_hit_rate,
        }
    finally:
        await conn.close()
