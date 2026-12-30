from __future__ import annotations

import json
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from ..auth import AuthUser, get_current_user
from ..db import get_db, load_runtime_config
from ..levels import LANGUAGES
from ..services.quota import get_user_quota, is_global_token_budget_exceeded, touch_user_active
from ..services.topic_bank import extract_stuck_lines, get_featured_topics, get_topic_by_id
from ..services.hint import get_reply_hints_cached
from ..services.review import generate_or_get_review
from ..services.translate import translate_turn_cached

router = APIRouter(prefix="/api", tags=["sessions"])


class CreateSessionPayload(BaseModel):
    language: str = "en"
    level: int = 1
    scenario_id: str | None = None
    topic_id: str | None = None
    custom_topic: str | None = None
    mode: str = "practice"  # "practice" | "exam"


@router.get("/topics/featured")
def featured_topics(language: str = "en", level: int = 1, limit: int = Query(6, ge=1, le=12)) -> dict:
    return {"topics": get_featured_topics(language, level, limit)}


@router.post("/sessions")
async def create_session(
    payload: CreateSessionPayload,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    lang_code = payload.language if payload.language in LANGUAGES else "en"
    level = max(1, min(6, payload.level))
    mode = "exam" if payload.mode == "exam" else "practice"
    cfg = await load_runtime_config()
    if await is_global_token_budget_exceeded(cfg):
        raise HTTPException(503, {"message": "今日系统对话额度已达上限，明天再来练习吧", "code": "GLOBAL_BUDGET_EXCEEDED"})
    await touch_user_active(user.id)
    quota = await get_user_quota(user.id, cfg)
    if not quota["unlimited"] and quota["remaining"] <= 0:
        raise HTTPException(429, {"message": "今日对话额度已用完", "code": "QUOTA_EXCEEDED", "quota": quota})

    conn = await get_db()
    try:
        scenario_id = payload.scenario_id
        scenario_title = (payload.custom_topic or "").strip()

        setup_stage = "active"
        topic_id = (payload.topic_id or "").strip() or None
        if topic_id:
            topic = get_topic_by_id(topic_id)
            if not topic:
                raise HTTPException(404, "场景不存在")
            lang_code, level, scenario_title = topic["language"], topic["level"], topic["title_zh"]
            scenario_id = None
        elif mode == "exam":
            scenario_title = f"L{level} 晋级考核"
            scenario_id = None
        elif scenario_id:
            cur = await conn.execute(
                "SELECT title FROM scenarios WHERE id = ? AND (is_preset = 1 OR user_id = ?)",
                (scenario_id, user.id),
            )
            row = await cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="场景不存在")
            scenario_title = row["title"]
        if not scenario_title:
            scenario_title = "新对话"
            setup_stage = "ask_topic"

        session_id = uuid.uuid4().hex[:16]
        await conn.execute(
            """
            INSERT INTO sessions (id, user_id, scenario_id, scenario_title, language, level, mode, engine_type, status, setup_stage, topic_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
            """,
            (session_id, user.id, scenario_id, scenario_title, lang_code, level, mode, cfg.engine_type, setup_stage, topic_id),
        )
        await conn.commit()
    finally:
        await conn.close()

    return {
        "session_id": session_id,
        "scenario_id": scenario_id,
        "topic_id": topic_id,
        "scenario_title": scenario_title,
        "language": lang_code,
        "level": level,
        "mode": mode,
        "setup_stage": setup_stage,
    }


@router.get("/sessions")
async def list_sessions(
    limit: int = 40,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    conn = await get_db()
    try:
        cur = await conn.execute(
            """
            SELECT
                s.id, s.scenario_title, s.language, s.level, s.mode,
                s.status, s.exam_passed, s.started_at, s.ended_at, s.review_json,
                (SELECT COUNT(*) FROM turns t WHERE t.session_id = s.id AND t.role = 'user') AS user_turns,
                (SELECT t.transcript FROM turns t WHERE t.session_id = s.id AND t.role = 'user' ORDER BY t.turn_index ASC LIMIT 1) AS first_user_turn
            FROM sessions s
            WHERE s.user_id = ?
            ORDER BY s.started_at DESC
            LIMIT ?
            """,
            (user.id, min(limit, 100)),
        )
        rows = await cur.fetchall()
    finally:
        await conn.close()

    items = []
    for r in rows:
        summary_zh = ""
        display_title = r["scenario_title"]
        if r["review_json"]:
            try:
                rev = json.loads(r["review_json"])
                summary_zh = rev.get("summary_zh", "")
                inferred = (rev.get("topic_title_zh") or "").strip()
                if inferred and display_title in ("自由聊", "新对话", ""):
                    display_title = inferred
            except Exception:
                summary_zh = ""
        items.append(
            {
                "id": r["id"],
                "scenario_title": display_title,
                "topic_preview": (r["first_user_turn"] or "").strip(),
                "language": r["language"],
                "level": r["level"],
                "mode": r["mode"],
                "status": r["status"],
                "exam_passed": None if r["exam_passed"] is None else bool(r["exam_passed"]),
                "started_at": r["started_at"],
                "ended_at": r["ended_at"],
                "user_turns": int(r["user_turns"]),
                "summary_zh": summary_zh,
            }
        )
    return {"sessions": items}


@router.get("/sessions/{session_id}")
async def get_session_detail(
    session_id: str,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    conn = await get_db()
    try:
        cur = await conn.execute(
            "SELECT * FROM sessions WHERE id = ? AND user_id = ?",
            (session_id, user.id),
        )
        session = await cur.fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="会话不存在")

        tcur = await conn.execute(
            """
            SELECT turn_index, role, transcript, translation_zh, correction_json, created_at
            FROM turns
            WHERE session_id = ?
            ORDER BY turn_index ASC
            """,
            (session_id,),
        )
        turns = []
        for t in await tcur.fetchall():
            turns.append(
                {
                    "turn_index": t["turn_index"],
                    "role": t["role"],
                    "transcript": t["transcript"],
                    "translation_zh": t["translation_zh"],
                    "correction": json.loads(t["correction_json"]) if t["correction_json"] else None,
                    "created_at": t["created_at"],
                }
            )
    finally:
        await conn.close()

    return {
        "session": {
            "id": session["id"],
            "topic_id": session["topic_id"],
            "scenario_title": session["scenario_title"],
            "language": session["language"],
            "level": session["level"],
            "mode": session["mode"],
            "status": session["status"],
            "exam_passed": None if session["exam_passed"] is None else bool(session["exam_passed"]),
            "started_at": session["started_at"],
            "ended_at": session["ended_at"],
            "review": json.loads(session["review_json"]) if session["review_json"] else None,
        },
        "turns": turns,
    }


async def _ensure_session_owner(session_id: str, user_id: str) -> str | None:
    conn = await get_db()
    try:
        cur = await conn.execute(
            "SELECT topic_id FROM sessions WHERE id = ? AND user_id = ?", (session_id, user_id)
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="会话不存在")
        return row["topic_id"]
    finally:
        await conn.close()


@router.get("/sessions/{session_id}/stuck-lines")
async def stuck_lines(session_id: str, user: AuthUser = Depends(get_current_user)) -> dict:
    topic_id = await _ensure_session_owner(session_id, user.id)
    topic = get_topic_by_id(topic_id) if topic_id else None
    if not topic:
        return {"topic_id": "", "stuck_lines": []}
    return {"topic_id": topic_id, "stuck_lines": extract_stuck_lines(topic)}


@router.post("/sessions/{session_id}/review")
async def create_or_get_review(
    session_id: str,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    await _ensure_session_owner(session_id, user.id)
    try:
        review = await generate_or_get_review(session_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="会话不存在")
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"review": review}


@router.post("/sessions/{session_id}/turns/{turn_index}/translate")
async def translate_turn(
    session_id: str,
    turn_index: int,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    await _ensure_session_owner(session_id, user.id)
    try:
        zh = await translate_turn_cached(session_id, turn_index)
    except KeyError:
        raise HTTPException(status_code=404, detail="对话句子不存在")
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"translation_zh": zh}


@router.post("/sessions/{session_id}/turns/{turn_index}/hint")
async def hint_turn(
    session_id: str,
    turn_index: int,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    await _ensure_session_owner(session_id, user.id)
    try:
        hints = await get_reply_hints_cached(session_id, turn_index)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"hints": hints}


@router.get("/expressions")
async def list_learned_expressions(
    limit: int = 80,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    conn = await get_db()
    try:
        cur = await conn.execute(
            """
            SELECT id, language, level, started_at, review_json
            FROM sessions
            WHERE user_id = ? AND review_json IS NOT NULL
            ORDER BY started_at DESC
            LIMIT 100
            """,
            (user.id,),
        )
        rows = await cur.fetchall()
        mcur = await conn.execute(
            """
            SELECT question_id, language, level, original, better, reason_zh, created_at
            FROM drill_mistakes
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 80
            """,
            (user.id,),
        )
        mistake_rows = await mcur.fetchall()
    finally:
        await conn.close()

    seen: set[str] = set()
    items = []
    for r in rows:
        try:
            data = json.loads(r["review_json"])
        except Exception:
            continue
        for h in data.get("highlights") or []:
            better = (h.get("better") or "").strip()
            if not better or better.lower() in seen:
                continue
            seen.add(better.lower())
            items.append(
                {
                    "session_id": r["id"],
                    "language": r["language"],
                    "level": r["level"],
                    "original": h.get("original", ""),
                    "better": better,
                    "reason_zh": h.get("reason_zh", ""),
                    "date": r["started_at"],
                }
            )
            if len(items) >= limit:
                break
        if len(items) >= limit:
            break

    for m in mistake_rows:
        if len(items) >= limit:
            break
        better = (m["better"] or "").strip()
        if not better or better.lower() in seen:
            continue
        seen.add(better.lower())
        items.append(
            {
                "session_id": f"drill-{m['question_id']}",
                "language": m["language"],
                "level": m["level"],
                "original": m["original"],
                "better": better,
                "reason_zh": m["reason_zh"],
                "date": m["created_at"],
            }
        )
    return {"expressions": items}
