from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

from ..auth import AuthUser, get_current_user
from ..db import ensure_user_progress, get_db, load_runtime_config
from ..engines import build_voice_engine
from ..levels import LANGUAGES, SLOTS_PER_LEVEL
from ..providers import build_asr_provider
from ..services.drill import DRILL_BY_ID, get_drill_question, get_drills_for_language, score_drill_answer

router = APIRouter(prefix="/api/drills", tags=["drills"])


class ScoreTextPayload(BaseModel):
    question_id: str
    transcript: str


class CompleteDrillPayload(BaseModel):
    language: str = "en"
    level: int = 1
    passed_count: int = 0


@router.get("")
async def list_drills(
    language: str = "en",
    level: int = 1,
    _user: AuthUser = Depends(get_current_user),
) -> dict:
    lang_code = language if language in LANGUAGES else "en"
    return {"questions": get_drills_for_language(lang_code, level)}


@router.get("/{question_id}/audio")
async def get_drill_audio(
    question_id: str,
    level: int = 1,
    voice: str = "",
    _user: AuthUser = Depends(get_current_user),
):
    q = get_drill_question(question_id)
    if not q:
        raise HTTPException(status_code=404, detail="题目不存在")
    cfg = await load_runtime_config()
    engine = build_voice_engine(cfg)
    try:
        audio = await engine.synthesize_opening(
            opening_text=q.prompt,
            language=q.language,
            level=max(1, min(6, level)),
            voice_override=voice.strip() or cfg.tts_voice,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"语音生成失败: {exc}")
    return Response(content=audio, media_type="audio/mpeg")


async def _record_drill_mistake_if_needed(user_id: str, question_id: str, result: dict) -> None:
    """Persist sub-optimal drill answers (< 80) into drill_mistakes so nothing is lost."""
    if result.get("score", 100) >= 80 or not result.get("transcript"):
        return
    q = get_drill_question(question_id)
    if not q:
        return
    conn = await get_db()
    try:
        await conn.execute(
            """
            INSERT INTO drill_mistakes (user_id, question_id, language, level, original, better, reason_zh)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                q.id,
                q.language,
                q.level,
                result["transcript"],
                result["sample_answer"],
                f"快练得分 {result['score']} · 参考地道表达",
            ),
        )
        await conn.commit()
    finally:
        await conn.close()


@router.post("/score-text")
async def score_drill_text(
    payload: ScoreTextPayload,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    try:
        res = score_drill_answer(payload.question_id, payload.transcript)
    except KeyError:
        raise HTTPException(status_code=404, detail="题目不存在")
    await _record_drill_mistake_if_needed(user.id, payload.question_id, res)
    return res


@router.post("/score-audio")
async def score_drill_audio(
    question_id: str = Form(...),
    mime_type: str = Form("audio/webm"),
    file: UploadFile = File(...),
    user: AuthUser = Depends(get_current_user),
) -> dict:
    q = get_drill_question(question_id)
    if not q:
        raise HTTPException(status_code=404, detail="题目不存在")

    max_bytes = 5 * 1024 * 1024
    audio_bytes = await file.read(max_bytes + 1)
    if len(audio_bytes) > max_bytes:
        raise HTTPException(status_code=413, detail="单次录音过长，请控制在 5MB 以内")
    cfg = await load_runtime_config()
    asr = build_asr_provider(cfg)
    try:
        transcript = await asr.transcribe(audio_bytes, mime_type, language=q.language)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    res = score_drill_answer(question_id, transcript)
    await _record_drill_mistake_if_needed(user.id, question_id, res)
    return res


@router.post("/complete")
async def complete_drill_set(
    payload: CompleteDrillPayload,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    """Record a completed 0-token drill set into progress slots if passed >= 2 questions."""
    lang_code = payload.language if payload.language in LANGUAGES else "en"
    if payload.passed_count < 2:
        return {"slot_incremented": False}

    conn = await get_db()
    try:
        await ensure_user_progress(conn, user.id)
        cur = await conn.execute(
            "SELECT current_level, completed_slots FROM user_progress WHERE user_id = ? AND language = ?",
            (user.id, lang_code),
        )
        row = await cur.fetchone()
        if row and int(row["current_level"]) == payload.level:
            new_slots = min(SLOTS_PER_LEVEL, int(row["completed_slots"]) + 1)
            await conn.execute(
                """
                UPDATE user_progress
                SET completed_slots = ?, updated_at = datetime('now')
                WHERE user_id = ? AND language = ?
                """,
                (new_slots, user.id, lang_code),
            )
            await conn.commit()
            return {"slot_incremented": True, "completed_slots": new_slots}
    finally:
        await conn.close()
    return {"slot_incremented": False}
