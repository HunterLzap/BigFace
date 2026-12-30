from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from typing import Any

from ..config import BASE_CONFIG, RuntimeConfig
from ..db import get_db
from ..levels import LANGUAGES
from .topic_bank import get_topic_bank_summary


async def read_activity_stats(conn, user_id: str) -> dict:
    rows = await conn.execute_fetchall("""
        SELECT activity_date FROM daily_user_activity WHERE user_id = ?
        AND activity_date BETWEEN date('now','localtime','-59 days') AND date('now','localtime')
    """, (user_id,))
    days = {date.fromisoformat(row[0]) for row in rows}
    today = date.today()
    day = today if today in days else today - timedelta(days=1)
    streak = 0
    while day in days:
        streak += 1
        day -= timedelta(days=1)
    count = await conn.execute_fetchall("SELECT COUNT(*) FROM saved_phrases WHERE user_id = ?", (user_id,))
    return {"streak_days": streak, "saved_phrases_count": count[0][0]}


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


_AUTH_TYPE = "CASE WHEN u.wechat_openid IS NOT NULL THEN 'wechat' ELSE 'password' END"
_USER_STATS = f"""
    SELECT u.id, u.username, u.nickname, u.avatar_url, {_AUTH_TYPE} AS auth_type, u.status,
           (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id) AS sessions_count,
           (SELECT COUNT(*) FROM sessions s JOIN turns t ON s.id = t.session_id
            WHERE s.user_id = u.id AND t.role = 'user'
              AND date(t.created_at,'localtime') = date('now','localtime')) AS turns_today,
           (SELECT COALESCE(SUM(prompt_tokens + completion_tokens), 0)
            FROM sessions s WHERE s.user_id = u.id) AS total_tokens
"""


async def admin_users(conn, default_limit: int, q="", auth_type="", status="", page=1, page_size=20,
                      user_id: str | None = None) -> dict:
    filters, args = [], []
    if user_id is not None:
        filters.append("u.id = ?")
        args.append(user_id)
    if q.strip():
        term = q.strip()
        filters.append(
            "(instr(lower(u.username), lower(?)) "
            "OR instr(lower(COALESCE(u.nickname, '')), lower(?)) "
            "OR instr(lower(u.id), lower(?)))"
        )
        args.extend([term, term, term])
    if auth_type:
        filters.append(f"{_AUTH_TYPE} = ?")
        args.append(auth_type)
    if status:
        filters.append("u.status = ?")
        args.append(status)
    where = " WHERE " + " AND ".join(filters) if filters else ""
    total = (await conn.execute_fetchall("SELECT COUNT(*) FROM users u" + where, args))[0][0]
    rows = await conn.execute_fetchall(_USER_STATS + f""",
            u.daily_turn_limit, COALESCE(u.daily_turn_limit, ?) AS effective_daily_limit,
            COALESCE(g.ad_views,0) AS ad_views_today, u.last_active_at, u.created_at
        FROM users u LEFT JOIN daily_quota_grants g
            ON g.user_id = u.id AND g.grant_date = date('now','localtime')
        {where}
        ORDER BY u.created_at DESC, u.id LIMIT ? OFFSET ?
    """, (default_limit, *args, page_size, (page - 1) * page_size))
    return {"total": total, "page": page, "page_size": page_size, "items": [dict(r) for r in rows]}


async def admin_dashboard(conn, cfg: RuntimeConfig | None = None) -> dict:
    rows = await conn.execute_fetchall("""
        WITH RECURSIVE days(d) AS (
            SELECT date('now','localtime','-6 days')
            UNION ALL SELECT date(d,'+1 day') FROM days WHERE d < date('now','localtime')
        ), activity AS (
            SELECT activity_date d, user_id FROM daily_user_activity
            UNION SELECT date(last_active_at), id FROM users WHERE last_active_at IS NOT NULL
            UNION SELECT date(started_at,'localtime'), user_id FROM sessions
                  WHERE user_id != 'default' AND started_at >= datetime('now','-7 days')
        ), active AS (
            SELECT d, COUNT(*) active_users FROM activity GROUP BY d
        ), calls AS (
            SELECT date(started_at,'localtime') d, COUNT(*) sessions,
                   SUM(prompt_tokens + completion_tokens) tokens
            FROM sessions WHERE started_at >= datetime('now','-7 days') GROUP BY d
        ), spoken AS (
            SELECT date(created_at,'localtime') d, COUNT(*) turns FROM turns
            WHERE role = 'user' AND created_at >= datetime('now','-7 days') GROUP BY d
        ), signups AS (
            SELECT date(created_at,'localtime') d, COUNT(*) new_users FROM users
            WHERE created_at >= datetime('now','-7 days') GROUP BY d
        )
        SELECT days.d AS date, COALESCE(new_users,0) new_users,
               COALESCE(active_users,0) active_users,
               COALESCE(sessions,0) sessions, COALESCE(turns,0) turns, COALESCE(tokens,0) tokens,
               (SELECT COALESCE(SUM(ad_views),0) FROM daily_quota_grants WHERE grant_date = days.d) ad_views
        FROM days LEFT JOIN active USING(d) LEFT JOIN calls USING(d) LEFT JOIN spoken USING(d) LEFT JOIN signups USING(d)
        ORDER BY days.d
    """)
    daily = [dict(row) for row in rows]
    overview = dict((await conn.execute_fetchall("""
        SELECT COUNT(*) total_users, COUNT(wechat_openid) wechat_users FROM users
    """))[0])
    overview.update({f"{key}_today": value for key, value in daily[-1].items() if key != "date"})
    upstream = dict((await conn.execute_fetchall("""
        SELECT COALESCE(SUM(CASE WHEN status != 'fallback' THEN 1 ELSE 0 END), 0) AS llm_total,
               COALESCE(SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END), 0) AS llm_ok,
               COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS llm_error,
               COALESCE(SUM(CASE WHEN status != 'fallback' AND detail LIKE '%429%' THEN 1 ELSE 0 END), 0) AS llm_rate_limited,
               COALESCE(SUM(CASE WHEN status = 'fallback' THEN 1 ELSE 0 END), 0) AS llm_fallback,
               COALESCE(ROUND(AVG(CASE WHEN status != 'fallback' THEN latency_ms END), 1), 0) AS llm_avg_latency_ms
        FROM api_logs WHERE kind = 'llm' AND created_at >= date('now','localtime')
          AND created_at < date('now','localtime','+1 day')
    """))[0])
    upstream["llm_success_rate"] = round(100 * upstream["llm_ok"] / max(1, upstream["llm_total"]), 1)
    tts = (await conn.execute_fetchall("""
        SELECT COALESCE(SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END), 0) AS ok,
               COALESCE(SUM(CASE WHEN status = 'fallback' THEN 1 ELSE 0 END), 0) AS fallback,
               COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS error
        FROM api_logs WHERE kind = 'tts' AND created_at >= date('now','localtime')
          AND created_at < date('now','localtime','+1 day')
    """))[0]
    # Each synthesis logs one outcome, including successful Edge retries.
    succeeded = tts["ok"] + tts["fallback"]
    total = succeeded + tts["error"]
    upstream.update(tts_total=total, tts_fallback=tts["fallback"],
                    tts_success_rate=round(100 * succeeded / total, 1) if total else None)
    languages = []
    for row in await conn.execute_fetchall("""
        SELECT language code, COUNT(*) sessions,
               SUM((SELECT COUNT(*) FROM turns t WHERE t.session_id = s.id AND role = 'user')) turns
        FROM sessions s GROUP BY language ORDER BY sessions DESC, language
    """):
        code = row["code"]
        languages.append({**dict(row), "name": LANGUAGES[code].name if code in LANGUAGES else code})
    top = await conn.execute_fetchall(_USER_STATS + """
        FROM users u ORDER BY total_tokens DESC, sessions_count DESC, u.id LIMIT 10
    """)
    active_cfg = cfg or BASE_CONFIG
    topic_summary = get_topic_bank_summary()
    system_status = {
        "llm_ready": bool(active_cfg.llm_base_url and active_cfg.llm_api_key and active_cfg.llm_model),
        "fallback_llm_ready": bool(
            active_cfg.fallback_llm_base_url and active_cfg.fallback_llm_api_key and active_cfg.fallback_llm_model
        ),
        "asr_ready": bool(active_cfg.asr_base_url and active_cfg.asr_api_key and active_cfg.asr_model),
        "tts_ready": (active_cfg.tts_provider or "edge").lower() == "edge"
        or bool(active_cfg.tts_base_url and active_cfg.tts_api_key),
        "wechat_ready": bool(active_cfg.wechat_app_id and active_cfg.wechat_app_secret),
        "ad_ready": bool(active_cfg.ad_unit_id),
        "topic_bank_total": topic_summary["total"],
    }
    return {
        "overview": overview,
        "daily_7d": daily,
        "upstream_today": upstream,
        "languages": languages,
        "top_users": [dict(row) for row in top],
        "system_status": system_status,
    }
