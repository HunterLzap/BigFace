from __future__ import annotations

import secrets
import uuid

import edge_tts
from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..auth import AuthUser, get_current_user, get_optional_user, serialize_user
from ..db import ensure_user_progress, get_db, load_runtime_config
from ..engines import build_voice_engine
from ..levels import LANGUAGES, LEVELS, SLOTS_PER_LEVEL
from ..services.avatar import (
    AVATAR_FILENAME_RE,
    AVATAR_MEDIA_TYPES,
    MAX_AVATAR_BYTES,
    delete_avatar_file,
    detect_image_ext,
    get_avatars_dir,
    is_owned_avatar_url,
)
from ..services.quota import claim_ad_ticket, get_user_quota, prepare_ad_ticket, touch_user_active
from ..services.stats import get_summary_stats, read_activity_stats

router = APIRouter(prefix="/api", tags=["home"])


class ClaimAdPayload(BaseModel):
    ticket: str


@router.post("/quota/ad/prepare")
async def prepare_ad(user: AuthUser = Depends(get_current_user)) -> dict:
    return await prepare_ad_ticket(user.id)


@router.post("/quota/ad/claim")
async def claim_ad(payload: ClaimAdPayload, user: AuthUser = Depends(get_current_user)) -> dict:
    return await claim_ad_ticket(user.id, payload.ticket)


class CreateScenarioPayload(BaseModel):
    title: str
    language: str = "en"
    level: int = 1
    system_prompt: str = ""


class UpdateProfilePayload(BaseModel):
    nickname: str | None = None
    avatar_url: str | None = None


@router.get("/home")
async def get_home(language: str = "en", user: AuthUser | None = Depends(get_optional_user)) -> dict:
    lang_code = language if language in LANGUAGES else "en"
    quota = None
    activity = {"streak_days": 0, "saved_phrases_count": 0}
    if user is None:
        progress_map = {}
        scenarios = []
        stats = {"streak_days": 0, "today_sentences": 0, "learned_sentences": 0}
    else:
        await touch_user_active(user.id)
        quota = await get_user_quota(user.id)
        progress_map, scenarios, activity = await _load_user_home(user.id, lang_code)
        stats = await get_summary_stats(user_id=user.id)

    initial = {"current_level": 1, "completed_slots": 0, "slots_per_level": SLOTS_PER_LEVEL, "exam_ready": False}
    lang_list = []
    for code, spec in LANGUAGES.items():
        lang_list.append(
            {
                "code": code,
                "name": spec.name,
                "native_name": spec.native_name,
                "progress": progress_map.get(code, initial),
                "levels": [
                    {
                        "level": lv.level,
                        "cefr": lv.cefr,
                        "label": lv.label,
                        "exam_ref": spec.exam_refs.get(lv.level, ""),
                    }
                    for lv in LEVELS.values()
                ],
            }
        )

    return {
        **activity,
        "today_turns": quota["used_today"] if quota else 0,
        "daily_goal_turns": 5,
        "quota": quota,
        "guest": user is None,
        "user": serialize_user(user) if user else None,
        "language": lang_code,
        "languages": lang_list,
        "progress": progress_map.get(lang_code, initial),
        "scenarios": scenarios,
        "stats": stats,
    }


async def _load_user_home(user_id: str, lang_code: str) -> tuple[dict, list, dict]:
    conn = await get_db()
    try:
        await ensure_user_progress(conn, user_id)
        await conn.commit()
        pcur = await conn.execute(
            "SELECT language, current_level, completed_slots FROM user_progress WHERE user_id = ?",
            (user_id,),
        )
        progress_map = {
            r["language"]: {
                "current_level": int(r["current_level"]),
                "completed_slots": int(r["completed_slots"]),
                "slots_per_level": SLOTS_PER_LEVEL,
                "exam_ready": int(r["completed_slots"]) >= SLOTS_PER_LEVEL,
            }
            for r in await pcur.fetchall()
        }

        scur = await conn.execute(
            """
            SELECT id, title, language, level, system_prompt, opening_line, is_preset
            FROM scenarios
            WHERE language = ? AND (is_preset = 1 OR user_id = ?)
            ORDER BY is_preset DESC, level ASC, created_at DESC
            """,
            (lang_code, user_id),
        )
        scenarios = [dict(r) for r in await scur.fetchall()]
        activity = await read_activity_stats(conn, user_id)
    finally:
        await conn.close()
    return progress_map, scenarios, activity


@router.post("/scenarios")
async def create_scenario(
    payload: CreateScenarioPayload,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="话题名称不能为空")
    lang_code = payload.language if payload.language in LANGUAGES else "en"
    level = max(1, min(6, payload.level))
    scenario_id = f"custom-{uuid.uuid4().hex[:10]}"
    prompt = payload.system_prompt.strip() or f"Have a natural, engaging conversation about: {title}."

    conn = await get_db()
    try:
        await conn.execute(
            """
            INSERT INTO scenarios (id, title, language, level, system_prompt, is_preset, user_id)
            VALUES (?, ?, ?, ?, ?, 0, ?)
            """,
            (scenario_id, title, lang_code, level, prompt, user.id),
        )
        await conn.commit()
    finally:
        await conn.close()

    return {
        "id": scenario_id,
        "title": title,
        "language": lang_code,
        "level": level,
        "system_prompt": prompt,
        "is_preset": 0,
    }


@router.get("/voices")
async def list_learner_voices(
    language: str = "en",
    _user: AuthUser = Depends(get_current_user),
) -> dict:
    """Return selectable voices matching the active cloud TTS model and target language."""
    lang_code = language if language in LANGUAGES else "en"
    cfg = await load_runtime_config()
    provider = (cfg.tts_provider or "edge").lower()
    voices: list[dict[str, str]] = [{"id": "", "label": "默认自动"}]

    if provider == "edge":
        try:
            all_voices = await edge_tts.list_voices()
            for v in all_voices:
                short_name = v.get("ShortName", "")
                locale = v.get("Locale", "")
                gender = "女" if v.get("Gender") == "Female" else "男"
                if locale.lower().startswith(f"{lang_code}-"):
                    # Friendly short label like "Ava · 美音女" or "Nanami · 女"
                    clean = short_name.split("-")[-1].replace("MultilingualNeural", "").replace("Neural", "")
                    region = locale.split("-")[-1]
                    voices.append({"id": short_name, "label": f"{clean} ({region} · {gender})"})
                    if len(voices) >= 25:
                        break
        except Exception:
            pass
    else:
        conn = await get_db()
        try:
            vcur = await conn.execute(
                "SELECT name, voice_ref FROM cloned_voices ORDER BY created_at DESC"
            )
            for row in await vcur.fetchall():
                voices.append({"id": row["voice_ref"], "label": f"克隆 · {row['name']}"})
        finally:
            await conn.close()

        if provider == "mimo":
            for v in ("mimo_default", "Mia", "Chloe", "Milo", "Dean", "冰糖", "茉莉"):
                voices.append({"id": v, "label": v})
        else:
            for v in ("alloy", "echo", "fable", "onyx", "nova", "shimmer"):
                voices.append({"id": v, "label": v})

    return {"provider": provider, "voices": voices}


@router.patch("/user/profile")
async def update_user_profile(
    payload: UpdateProfilePayload,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    columns: list[str] = []
    values: list[str | None] = []
    new_nickname = user.nickname
    new_avatar_url = user.avatar_url

    if payload.nickname is not None:
        val = payload.nickname.strip()
        if len(val) > 24:
            raise HTTPException(status_code=400, detail="昵称不能超过 24 个字")
        new_nickname = val or None
        columns.append("nickname = ?")
        values.append(new_nickname)

    if payload.avatar_url is not None:
        val = payload.avatar_url.strip()
        if val and not is_owned_avatar_url(val, user.id):
            raise HTTPException(status_code=400, detail="头像地址无效")
        new_avatar_url = val or None
        columns.append("avatar_url = ?")
        values.append(new_avatar_url)

    old_avatar_to_delete: str | None = None
    if columns:
        conn = await get_db()
        try:
            if payload.avatar_url is not None and not new_avatar_url:
                cur = await conn.execute("SELECT avatar_url FROM users WHERE id = ?", (user.id,))
                row = await cur.fetchone()
                if row:
                    old_avatar_to_delete = row["avatar_url"]
            await conn.execute(
                f"UPDATE users SET {', '.join(columns)} WHERE id = ?",
                (*values, user.id),
            )
            await conn.commit()
        finally:
            await conn.close()
        if old_avatar_to_delete:
            delete_avatar_file(old_avatar_to_delete, owner_user_id=user.id)

    return {
        "ok": True,
        "user": {
            "id": user.id,
            "username": user.username,
            "nickname": new_nickname,
            "avatar_url": new_avatar_url,
        },
    }


@router.post("/user/avatar")
async def upload_user_avatar(
    file: UploadFile = File(...),
    user: AuthUser = Depends(get_current_user),
) -> dict:
    data = await file.read(MAX_AVATAR_BYTES + 1)
    if len(data) > MAX_AVATAR_BYTES:
        raise HTTPException(status_code=413, detail="头像图片不能超过 2MB")

    ext = detect_image_ext(data)
    if not ext:
        raise HTTPException(status_code=400, detail="仅支持 PNG、JPG 或 WebP 图片")

    avatars_dir = get_avatars_dir()
    avatars_dir.mkdir(parents=True, exist_ok=True)
    filename = f"{user.id}_{secrets.token_hex(4)}.{ext}"
    dest = avatars_dir / filename
    dest.write_bytes(data)
    avatar_url = f"/api/avatars/{filename}"

    old_avatar_url = user.avatar_url
    conn = await get_db()
    try:
        cur = await conn.execute("SELECT avatar_url FROM users WHERE id = ?", (user.id,))
        row = await cur.fetchone()
        if row:
            old_avatar_url = row["avatar_url"]
        await conn.execute(
            "UPDATE users SET avatar_url = ? WHERE id = ?",
            (avatar_url, user.id),
        )
        await conn.commit()
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    finally:
        await conn.close()

    if old_avatar_url and old_avatar_url != avatar_url:
        delete_avatar_file(old_avatar_url, owner_user_id=user.id)

    return {
        "ok": True,
        "avatar_url": avatar_url,
        "user": {
            "id": user.id,
            "username": user.username,
            "nickname": user.nickname,
            "avatar_url": avatar_url,
        },
    }


@router.get("/avatars/{filename}")
async def get_avatar_file(filename: str) -> FileResponse:
    match = AVATAR_FILENAME_RE.fullmatch(filename)
    if not match:
        raise HTTPException(status_code=404, detail="头像不存在")
    path = get_avatars_dir() / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail="头像不存在")
    return FileResponse(
        path,
        media_type=AVATAR_MEDIA_TYPES[match.group(1)],
        headers={"Cache-Control": "public, max-age=604800"},
    )


class SavePhrasePayload(BaseModel):
    language: str = "en"
    original: str = Field("", max_length=300)
    better_expression: str = Field(max_length=300)
    note: str = Field("", max_length=200)
    source_session_id: str | None = None


@router.get("/phrases")
async def list_phrases(language: str = "", limit: int = Query(50, ge=1, le=200),
                       offset: int = Query(0, ge=0),
                       user: AuthUser = Depends(get_current_user)) -> dict:
    conn = await get_db()
    try:
        where = "WHERE user_id = ? AND (? = '' OR language = ?)"
        args = (user.id, language, language)
        total = await conn.execute_fetchall(f"SELECT COUNT(*) FROM saved_phrases {where}", args)
        rows = await conn.execute_fetchall(
            f"SELECT * FROM saved_phrases {where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?",
            (*args, limit, offset),
        )
        return {"items": [dict(row) for row in rows], "total": total[0][0]}
    finally:
        await conn.close()


@router.post("/phrases")
async def save_phrase(payload: SavePhrasePayload, user: AuthUser = Depends(get_current_user)) -> dict:
    better = payload.better_expression.strip()
    if not better:
        raise HTTPException(400, "表达不能为空")
    source = payload.source_session_id or None
    conn = await get_db()
    try:
        await conn.execute("BEGIN IMMEDIATE")
        if source and not await conn.execute_fetchall(
            "SELECT 1 FROM sessions WHERE id = ? AND user_id = ?", (source, user.id)
        ):
            raise HTTPException(404, "会话不存在")
        cursor = await conn.execute("""
            INSERT OR IGNORE INTO saved_phrases
                (id, user_id, language, original, better_expression, note, source_session_id)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (uuid.uuid4().hex, user.id, payload.language, payload.original, better, payload.note, source))
        rows = await conn.execute_fetchall(
            "SELECT * FROM saved_phrases WHERE user_id = ? AND language = ? AND better_expression = ?",
            (user.id, payload.language, better),
        )
        await conn.commit()
        return {"item": dict(rows[0]), "already_saved": cursor.rowcount == 0}
    finally:
        await conn.close()


@router.delete("/phrases/{phrase_id}")
async def delete_phrase(phrase_id: str, user: AuthUser = Depends(get_current_user)) -> dict:
    conn = await get_db()
    try:
        cursor = await conn.execute("DELETE FROM saved_phrases WHERE id = ? AND user_id = ?", (phrase_id, user.id))
        if not cursor.rowcount:
            raise HTTPException(404, "表达不存在")
        await conn.commit()
        return {"ok": True}
    finally:
        await conn.close()


@router.get("/phrases/{phrase_id}/audio")
async def phrase_audio(phrase_id: str, user: AuthUser = Depends(get_current_user)) -> Response:
    conn = await get_db()
    try:
        rows = await conn.execute_fetchall(
            "SELECT language, better_expression FROM saved_phrases WHERE id = ? AND user_id = ?", (phrase_id, user.id)
        )
        if not rows:
            raise HTTPException(404, "表达不存在")
    finally:
        await conn.close()
    cfg = await load_runtime_config()
    audio = await build_voice_engine(cfg).synthesize_opening(
        opening_text=rows[0]["better_expression"], language=rows[0]["language"], level=1, voice_override=cfg.tts_voice,
    )
    return Response(content=audio, media_type="audio/mpeg", headers={"Cache-Control": "private, no-store"})
