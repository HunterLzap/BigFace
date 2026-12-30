from __future__ import annotations

import secrets
import time

import aiosqlite
from fastapi import HTTPException

from ..config import RuntimeConfig
from ..db import get_db, load_runtime_config

AD_MIN_WAIT_SECONDS = 10
AD_TICKET_TTL_SECONDS = 600


async def get_global_token_usage_today() -> int:
    conn = await get_db()
    try:
        rows = await conn.execute_fetchall("""
            SELECT COALESCE(SUM(tokens_in + tokens_out), 0) FROM upstream_call_logs
            WHERE local_created_at >= date('now', 'localtime')
              AND local_created_at < date('now', 'localtime', '+1 day')
        """)
        return rows[0][0]
    finally:
        await conn.close()


async def is_global_token_budget_exceeded(cfg: RuntimeConfig) -> bool:
    return cfg.global_daily_token_limit > 0 and await get_global_token_usage_today() >= cfg.global_daily_token_limit


async def read_quota(conn: aiosqlite.Connection, user_id: str, cfg: RuntimeConfig) -> dict:
    row = (await conn.execute_fetchall("""
        SELECT COALESCE(u.daily_turn_limit, ?) AS base_limit,
               COALESCE(g.ad_views, 0) AS views, COALESCE(g.bonus_turns, 0) AS bonus,
               (SELECT COUNT(*) FROM sessions s JOIN turns t ON t.session_id = s.id
                WHERE s.user_id = x.id AND t.role = 'user'
                AND date(t.created_at,'localtime') = date('now','localtime')) AS used
        FROM (SELECT ? AS id) x
        LEFT JOIN users u ON u.id = x.id
        LEFT JOIN daily_quota_grants g ON g.user_id = x.id AND g.grant_date = date('now','localtime')
    """, (cfg.default_daily_turn_limit, user_id)))[0]
    base = row["base_limit"]
    total = base + row["bonus"] if base else 0
    return {
        "used_today": row["used"],
        "base_limit": base,
        "bonus_today": row["bonus"],
        "total_limit": total,
        "remaining": max(0, total - row["used"]) if base else 999999,
        "unlimited": base == 0,
        "ad_enabled": bool(cfg.ad_unit_id),
        "ad_unit_id": cfg.ad_unit_id,
        "ad_reward_turns": cfg.ad_reward_turns,
        "ad_views_today": row["views"],
        "ad_daily_max_views": cfg.ad_daily_max_views,
        "can_watch_ad": bool(base) and bool(cfg.ad_unit_id) and row["views"] < cfg.ad_daily_max_views,
    }


async def get_user_quota(user_id: str, cfg: RuntimeConfig | None = None, db_path: str | None = None) -> dict:
    cfg = cfg or await load_runtime_config(db_path)
    conn = await get_db(db_path)
    try:
        return await read_quota(conn, user_id, cfg)
    finally:
        await conn.close()


async def touch_user_active(user_id: str, db_path: str | None = None) -> None:
    conn = await get_db(db_path)
    try:
        await conn.execute("UPDATE users SET last_active_at = datetime('now','localtime') WHERE id = ?", (user_id,))
        if user_id != "default":
            await conn.execute("""
                INSERT OR IGNORE INTO daily_user_activity(activity_date, user_id)
                SELECT date(last_active_at), id FROM users WHERE id = ?
            """, (user_id,))
            await conn.execute("DELETE FROM daily_user_activity WHERE activity_date < date('now','localtime','-59 days')")
        await conn.commit()
    finally:
        await conn.close()


async def _check_ad(conn: aiosqlite.Connection, user_id: str, cfg: RuntimeConfig) -> str:
    if not cfg.ad_unit_id:
        raise HTTPException(400, "激励广告未开启")
    day, views = (await conn.execute_fetchall("""
        SELECT date('now','localtime'), COALESCE((
            SELECT ad_views FROM daily_quota_grants WHERE user_id = ? AND grant_date = date('now','localtime')
        ), 0)
    """, (user_id,)))[0]
    if views >= cfg.ad_daily_max_views:
        raise HTTPException(429, "今日广告次数已用完")
    return day


async def prepare_ad_ticket(user_id: str, db_path: str | None = None) -> dict:
    cfg = await load_runtime_config(db_path)
    conn = await get_db(db_path)
    try:
        await conn.execute("BEGIN IMMEDIATE")
        await _check_ad(conn, user_id, cfg)
        now = time.time()
        ticket = secrets.token_urlsafe(32)
        await conn.execute("DELETE FROM ad_claim_tickets WHERE created_at <= ?", (now - AD_TICKET_TTL_SECONDS,))
        await conn.execute("DELETE FROM ad_claim_tickets WHERE user_id = ? AND claimed_at IS NULL", (user_id,))
        await conn.execute("INSERT INTO ad_claim_tickets(ticket,user_id,created_at) VALUES (?,?,?)",
                           (ticket, user_id, now))
        await conn.commit()
        return {"ticket": ticket, "ad_unit_id": cfg.ad_unit_id, "reward_turns": cfg.ad_reward_turns}
    finally:
        await conn.close()


async def claim_ad_ticket(user_id: str, ticket: str, db_path: str | None = None) -> dict:
    cfg = await load_runtime_config(db_path)
    conn = await get_db(db_path)
    try:
        await conn.execute("BEGIN IMMEDIATE")
        now = time.time()
        rows = await conn.execute_fetchall("""
            SELECT created_at FROM ad_claim_tickets WHERE ticket = ? AND user_id = ? AND claimed_at IS NULL
        """, (ticket, user_id))
        if not rows or now - rows[0][0] >= AD_TICKET_TTL_SECONDS:
            raise HTTPException(400, "广告凭证无效或已过期")
        if now - rows[0][0] < AD_MIN_WAIT_SECONDS:
            raise HTTPException(400, "请完整观看广告后再领取")
        day = await _check_ad(conn, user_id, cfg)
        await conn.execute("UPDATE ad_claim_tickets SET claimed_at = ? WHERE ticket = ?", (now, ticket))
        await conn.execute("""
            INSERT INTO daily_quota_grants(user_id,grant_date,ad_views,bonus_turns) VALUES (?,?,1,?)
            ON CONFLICT(user_id,grant_date) DO UPDATE SET
                ad_views = ad_views + 1, bonus_turns = bonus_turns + excluded.bonus_turns,
                updated_at = datetime('now','localtime')
        """, (user_id, day, cfg.ad_reward_turns))
        quota = await read_quota(conn, user_id, cfg)
        await conn.commit()
        return {"ok": True, "reward_turns": cfg.ad_reward_turns, "quota": quota}
    finally:
        await conn.close()
