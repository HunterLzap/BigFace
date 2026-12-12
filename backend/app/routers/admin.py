from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel

from ..auth import check_admin_secret, is_admin_auth_enabled, require_admin
from ..db import get_db, load_runtime_config
from ..services.stats import get_token_usage_stats

ADMIN_HTML = Path(__file__).resolve().parent.parent / "static" / "admin.html"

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


@router.get("/admin")
async def serve_admin_page():
    return FileResponse(str(ADMIN_HTML))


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
    finally:
        await conn.close()

    return {
        "config": cfg.masked_dict(),
        "usage": {
            **usage,
            "sessions_count": sessions_count,
            "user_turns_count": user_turns_count,
        },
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
