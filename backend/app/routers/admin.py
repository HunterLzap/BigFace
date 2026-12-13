from __future__ import annotations

import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel

from ..auth import check_admin_secret, is_admin_auth_enabled, require_admin
from ..config import BASE_CONFIG
from ..db import get_db, load_runtime_config
from ..services.stats import get_token_usage_stats

router = APIRouter(tags=["admin"])


class AdminVerifyPayload(BaseModel):
    password: str


class UpdateAdminSettingsPayload(BaseModel):
    engine_type: str | None = None
    llm_base_url: str | None = None
    llm_api_key: str | None = None
    llm_model: str | None = None
    review_llm_base_url: str | None = None
    review_llm_api_key: str | None = None
    review_llm_model: str | None = None
    asr_provider: str | None = None
    asr_base_url: str | None = None
    asr_api_key: str | None = None
    asr_model: str | None = None
    tts_provider: str | None = None
    tts_base_url: str | None = None
    tts_api_key: str | None = None
    tts_model: str | None = None
    tts_voice: str | None = None


class RegisterVoicePayload(BaseModel):
    name: str
    voice_ref: str


@router.get("/api/admin/auth/status")
async def admin_auth_status(request: Request) -> dict:
    required = is_admin_auth_enabled()
    if not required:
        return {"required": False, "authenticated": True}
    token = (
        request.headers.get("X-Admin-Password")
        or request.cookies.get("bigface_admin")
        or request.query_params.get("admin_key")
    )
    return {"required": True, "authenticated": check_admin_secret(token)}


@router.post("/api/admin/auth/verify")
async def admin_verify(payload: AdminVerifyPayload, response: Response) -> dict:
    if not check_admin_secret(payload.password):
        raise HTTPException(status_code=401, detail="管理员口令不正确")
    response.set_cookie(
        key="bigface_admin",
        value=payload.password.strip(),
        httponly=True,
        samesite="lax",
        max_age=60 * 60 * 24 * 14,
    )
    return {"ok": True}


async def _get_admin_overview() -> dict:
    cfg = await load_runtime_config()
    usage = await get_token_usage_stats()
    conn = await get_db()
    try:
        scur = await conn.execute("SELECT COUNT(*) AS cnt FROM sessions")
        sessions_count = int((await scur.fetchone())["cnt"])
        tcur = await conn.execute("SELECT COUNT(*) AS cnt FROM turns WHERE role = 'user'")
        user_turns_count = int((await tcur.fetchone())["cnt"])
        vcur = await conn.execute(
            "SELECT id, name, voice_ref, audio_path, created_at FROM cloned_voices ORDER BY created_at DESC"
        )
        voices = [dict(r) for r in await vcur.fetchall()]
    finally:
        await conn.close()

    return {
        "config": cfg.masked_dict(),
        "usage": {
            **usage,
            "sessions_count": sessions_count,
            "user_turns_count": user_turns_count,
        },
        "voices": voices,
    }


@router.get("/api/admin/settings", dependencies=[Depends(require_admin)])
async def get_admin_settings() -> dict:
    return await _get_admin_overview()


@router.put("/api/admin/settings", dependencies=[Depends(require_admin)])
async def update_admin_settings(payload: UpdateAdminSettingsPayload) -> dict:
    updates = payload.model_dump(exclude_none=True)
    key_fields = {"llm_api_key", "review_llm_api_key", "asr_api_key", "tts_api_key"}

    conn = await get_db()
    try:
        for k, v in updates.items():
            val = v.strip()
            if k in key_fields and val == "":
                continue
            await conn.execute(
                """
                INSERT INTO app_settings (key, value, updated_at)
                VALUES (?, ?, datetime('now'))
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
                """,
                (k, val),
            )
        await conn.commit()
    finally:
        await conn.close()

    return await _get_admin_overview()


@router.post("/api/admin/voices/upload", dependencies=[Depends(require_admin)])
async def upload_cloned_voice(
    name: str = Form(...),
    file: UploadFile = File(...),
) -> dict:
    clean_name = name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="请输入音色名称")

    raw = await file.read()
    if not raw or len(raw) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="音频文件无效或超过 10MB")

    voices_dir = Path(BASE_CONFIG.db_path).resolve().parent / "voices"
    voices_dir.mkdir(parents=True, exist_ok=True)
    ext = Path(file.filename or "ref.wav").suffix.lower()
    if ext not in {".wav", ".mp3", ".m4a", ".ogg", ".webm"}:
        ext = ".wav"

    voice_id = f"v-{uuid.uuid4().hex[:10]}"
    dest = voices_dir / f"{voice_id}{ext}"
    dest.write_bytes(raw)
    voice_ref = f"local:{dest}"

    conn = await get_db()
    try:
        await conn.execute(
            """
            INSERT INTO cloned_voices (id, name, voice_ref, audio_path)
            VALUES (?, ?, ?, ?)
            """,
            (voice_id, clean_name, voice_ref, str(dest)),
        )
        await conn.commit()
    finally:
        await conn.close()

    return await _get_admin_overview()


@router.post("/api/admin/voices/register", dependencies=[Depends(require_admin)])
async def register_cloned_voice(payload: RegisterVoicePayload) -> dict:
    clean_name = payload.name.strip()
    clean_ref = payload.voice_ref.strip()
    if not clean_name or not clean_ref:
        raise HTTPException(status_code=400, detail="名称和音色 ID 不能为空")

    voice_id = f"v-{uuid.uuid4().hex[:10]}"
    conn = await get_db()
    try:
        await conn.execute(
            """
            INSERT INTO cloned_voices (id, name, voice_ref)
            VALUES (?, ?, ?)
            """,
            (voice_id, clean_name, clean_ref),
        )
        await conn.commit()
    finally:
        await conn.close()

    return await _get_admin_overview()


@router.delete("/api/admin/voices/{voice_id}", dependencies=[Depends(require_admin)])
async def delete_cloned_voice(voice_id: str) -> dict:
    conn = await get_db()
    try:
        cur = await conn.execute("SELECT audio_path FROM cloned_voices WHERE id = ?", (voice_id,))
        row = await cur.fetchone()
        if row and row["audio_path"]:
            try:
                Path(row["audio_path"]).unlink(missing_ok=True)
            except Exception:
                pass
        await conn.execute("DELETE FROM cloned_voices WHERE id = ?", (voice_id,))
        await conn.commit()
    finally:
        await conn.close()

    return await _get_admin_overview()
