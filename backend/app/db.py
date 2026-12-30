from __future__ import annotations

from pathlib import Path

import aiosqlite

from .config import BASE_CONFIG, RuntimeConfig
from .levels import LANGUAGES, PRESET_SCENARIOS

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS language_progress (
    language TEXT PRIMARY KEY,
    current_level INTEGER NOT NULL DEFAULT 1,
    completed_slots INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS scenarios (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    language TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 1,
    system_prompt TEXT NOT NULL,
    opening_line TEXT,
    voice_id TEXT,
    is_preset INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    scenario_id TEXT,
    scenario_title TEXT NOT NULL,
    language TEXT NOT NULL,
    level INTEGER NOT NULL,
    mode TEXT NOT NULL DEFAULT 'practice',
    engine_type TEXT NOT NULL DEFAULT 'cascaded',
    status TEXT NOT NULL DEFAULT 'active',
    setup_stage TEXT NOT NULL DEFAULT 'active',
    scenario_prompt TEXT,
    exam_passed INTEGER,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    cached_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    ended_at TEXT,
    review_json TEXT
);

CREATE TABLE IF NOT EXISTS turns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    turn_index INTEGER NOT NULL,
    role TEXT NOT NULL,
    transcript TEXT NOT NULL,
    translation_zh TEXT,
    correction_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_turns_session ON turns(session_id, turn_index);
CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cloned_voices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    voice_ref TEXT NOT NULL,
    audio_path TEXT,
    ref_text TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admin_sessions (
    token TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_phrases (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'en',
    original TEXT NOT NULL DEFAULT '',
    better_expression TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    source_session_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, language, better_expression)
);
CREATE INDEX IF NOT EXISTS idx_saved_phrases_user_created ON saved_phrases(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_progress (
    user_id TEXT NOT NULL,
    language TEXT NOT NULL,
    current_level INTEGER NOT NULL DEFAULT 1,
    completed_slots INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, language)
);

CREATE TABLE IF NOT EXISTS drill_mistakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL DEFAULT 'default',
    question_id TEXT NOT NULL,
    language TEXT NOT NULL,
    level INTEGER NOT NULL,
    original TEXT NOT NULL,
    better TEXT NOT NULL,
    reason_zh TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS daily_user_activity (
    activity_date TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (activity_date, user_id)
);

CREATE TABLE IF NOT EXISTS daily_quota_grants (
    user_id TEXT NOT NULL,
    grant_date TEXT NOT NULL,
    ad_views INTEGER NOT NULL DEFAULT 0,
    bonus_turns INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    PRIMARY KEY (user_id, grant_date)
);

CREATE INDEX IF NOT EXISTS idx_quota_grant_date ON daily_quota_grants(grant_date);

CREATE TABLE IF NOT EXISTS ad_claim_tickets (
    ticket TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at REAL NOT NULL,
    claimed_at REAL
);
CREATE INDEX IF NOT EXISTS idx_ad_ticket_created ON ad_claim_tickets(created_at);

CREATE TABLE IF NOT EXISTS api_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    cached_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    finish_reason TEXT,
    detail TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- api_logs stores local wall time. Expose the same calls in UTC without double logging.
CREATE VIEW IF NOT EXISTS upstream_call_logs AS
SELECT id, kind AS service, model AS provider, status, detail AS error_message,
       prompt_tokens AS tokens_in, completion_tokens AS tokens_out,
       created_at AS local_created_at, datetime(created_at,'utc') AS created_at
FROM api_logs;

CREATE INDEX IF NOT EXISTS idx_api_logs_time ON api_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_api_logs_created ON api_logs(id DESC);
"""


async def get_db(db_path: str | None = None) -> aiosqlite.Connection:
    target = Path(db_path or BASE_CONFIG.db_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = await aiosqlite.connect(str(target))
    conn.row_factory = aiosqlite.Row
    try:
        await conn.executescript("""
            PRAGMA busy_timeout=5000;
            PRAGMA foreign_keys=ON;
        """)
    except BaseException:
        await conn.close()
        raise
    return conn


async def _safe_add_column(conn: aiosqlite.Connection, table: str, col_def: str) -> None:
    try:
        await conn.execute(f"ALTER TABLE {table} ADD COLUMN {col_def}")
    except aiosqlite.OperationalError as exc:
        if "duplicate column name" not in str(exc):
            raise


async def _prune_logs(conn: aiosqlite.Connection) -> None:
    await conn.execute("""
        DELETE FROM api_logs WHERE created_at < datetime('now','localtime','-14 days')
        AND id < (SELECT id FROM api_logs ORDER BY id DESC LIMIT 1 OFFSET 9999)
    """)


async def ensure_user_progress(conn: aiosqlite.Connection, user_id: str) -> None:
    for lang_code in LANGUAGES:
        await conn.execute(
            """
            INSERT OR IGNORE INTO user_progress (user_id, language, current_level, completed_slots)
            VALUES (?, ?, 1, 0)
            """,
            (user_id, lang_code),
        )


async def init_db(db_path: str | None = None) -> None:
    conn = await get_db(db_path)
    try:
        await conn.executescript("""
            PRAGMA journal_mode=WAL;
            PRAGMA synchronous=NORMAL;
        """)
        await conn.executescript(SCHEMA_SQL)
        # Safe in-place migration for existing cloud SQLite DBs
        await _safe_add_column(conn, "users", "wechat_openid TEXT")
        await conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_wechat_openid "
            "ON users(wechat_openid) WHERE wechat_openid IS NOT NULL"
        )
        await _safe_add_column(conn, "scenarios", "user_id TEXT")
        await _safe_add_column(conn, "sessions", "user_id TEXT NOT NULL DEFAULT 'default'")
        await _safe_add_column(conn, "sessions", "setup_stage TEXT NOT NULL DEFAULT 'active'")
        await _safe_add_column(conn, "sessions", "scenario_prompt TEXT")
        await _safe_add_column(conn, "sessions", "topic_id TEXT")
        await _safe_add_column(conn, "drill_mistakes", "user_id TEXT NOT NULL DEFAULT 'default'")

        await _safe_add_column(conn, "users", "status TEXT NOT NULL DEFAULT 'active'")
        await _safe_add_column(conn, "users", "daily_turn_limit INTEGER")
        await _safe_add_column(conn, "users", "last_active_at TEXT")
        await _safe_add_column(conn, "users", "nickname TEXT")
        await _safe_add_column(conn, "users", "avatar_url TEXT")
        await conn.executescript("""
            CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at DESC, id);
            CREATE INDEX IF NOT EXISTS idx_turns_user_created ON turns(created_at) WHERE role = 'user';
            CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, started_at DESC);
            CREATE INDEX IF NOT EXISTS idx_drill_mistakes_user ON drill_mistakes(user_id);
            CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
            CREATE INDEX IF NOT EXISTS idx_api_logs_kind_created ON api_logs(kind, created_at DESC);
        """)
        await _prune_logs(conn)

        for lang_code in LANGUAGES:
            await conn.execute(
                """
                INSERT OR IGNORE INTO language_progress (language, current_level, completed_slots)
                VALUES (?, 1, 0)
                """,
                (lang_code,),
            )
        await ensure_user_progress(conn, "default")
        # Copy any legacy single-user progress into default user_progress on first migration
        await conn.execute(
            """
            UPDATE user_progress
            SET current_level = COALESCE(
                    (SELECT lp.current_level FROM language_progress lp WHERE lp.language = user_progress.language),
                    current_level
                ),
                completed_slots = COALESCE(
                    (SELECT lp.completed_slots FROM language_progress lp WHERE lp.language = user_progress.language),
                    completed_slots
                )
            WHERE user_id = 'default' AND current_level = 1 AND completed_slots = 0
            """
        )
        for sc in PRESET_SCENARIOS:
            await conn.execute(
                """
                INSERT OR IGNORE INTO scenarios
                    (id, title, language, level, system_prompt, opening_line, is_preset)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sc["id"],
                    sc["title"],
                    sc["language"],
                    sc["level"],
                    sc["system_prompt"],
                    sc.get("opening_line"),
                    sc["is_preset"],
                ),
            )
        await conn.commit()
    finally:
        await conn.close()


async def record_api_log(
    kind: str,
    model: str,
    status: str,
    latency_ms: int = 0,
    prompt_tokens: int = 0,
    cached_tokens: int = 0,
    completion_tokens: int = 0,
    finish_reason: str = "",
    detail: str = "",
    db_path: str | None = None,
) -> None:
    try:
        conn = await get_db(db_path)
        try:
            cursor = await conn.execute(
                """
                INSERT INTO api_logs
                    (kind, model, status, latency_ms, prompt_tokens, cached_tokens, completion_tokens, finish_reason, detail)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    kind,
                    model,
                    status,
                    int(latency_ms),
                    int(prompt_tokens),
                    int(cached_tokens),
                    int(completion_tokens),
                    finish_reason[:40],
                    detail[:200],
                ),
            )
            if cursor.lastrowid % 200 == 0:
                await _prune_logs(conn)
            await conn.commit()
        finally:
            await conn.close()
    except Exception:
        pass


async def load_runtime_config(db_path: str | None = None) -> RuntimeConfig:
    conn = await get_db(db_path)
    try:
        cursor = await conn.execute("SELECT key, value FROM app_settings")
        rows = await cursor.fetchall()
        overrides = {row["key"]: row["value"] for row in rows}
        return BASE_CONFIG.with_overrides(overrides)
    finally:
        await conn.close()
