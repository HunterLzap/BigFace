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

CREATE TABLE IF NOT EXISTS drill_mistakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question_id TEXT NOT NULL,
    language TEXT NOT NULL,
    level INTEGER NOT NULL,
    original TEXT NOT NULL,
    better TEXT NOT NULL,
    reason_zh TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
"""


async def get_db(db_path: str | None = None) -> aiosqlite.Connection:
    target = Path(db_path or BASE_CONFIG.db_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = await aiosqlite.connect(str(target))
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA foreign_keys = ON;")
    return conn


async def init_db(db_path: str | None = None) -> None:
    conn = await get_db(db_path)
    try:
        await conn.executescript(SCHEMA_SQL)
        for lang_code in LANGUAGES:
            await conn.execute(
                """
                INSERT OR IGNORE INTO language_progress (language, current_level, completed_slots)
                VALUES (?, 1, 0)
                """,
                (lang_code,),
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


async def load_runtime_config(db_path: str | None = None) -> RuntimeConfig:
    conn = await get_db(db_path)
    try:
        cursor = await conn.execute("SELECT key, value FROM app_settings")
        rows = await cursor.fetchall()
        overrides = {row["key"]: row["value"] for row in rows}
        return BASE_CONFIG.with_overrides(overrides)
    finally:
        await conn.close()
