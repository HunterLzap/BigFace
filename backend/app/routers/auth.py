from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from ..auth import check_access_code, is_auth_enabled

router = APIRouter(prefix="/api/auth", tags=["auth"])


class VerifyPayload(BaseModel):
    code: str


@router.get("/status")
async def auth_status(request: Request) -> dict:
    required = is_auth_enabled()
    if not required:
        return {"required": False, "authenticated": True}
    token = (
        request.headers.get("X-Access-Code")
        or request.cookies.get("bigface_code")
        or request.query_params.get("code")
    )
    return {"required": True, "authenticated": check_access_code(token)}


@router.post("/verify")
async def verify_code(payload: VerifyPayload, response: Response) -> dict:
    if not check_access_code(payload.code):
        raise HTTPException(status_code=401, detail="访问口令不正确")
    response.set_cookie(
        key="bigface_code",
        value=payload.code.strip(),
        httponly=True,
        samesite="lax",
        max_age=60 * 60 * 24 * 30,
    )
    return {"ok": True}
