from __future__ import annotations

import secrets

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from ..auth import (
    check_access_code,
    has_registered_users,
    is_auth_enabled,
    resolve_user_by_token,
    verify_password,
)
from ..db import get_db

router = APIRouter(prefix="/api/auth", tags=["auth"])


class VerifyPayload(BaseModel):
    code: str


class LoginPayload(BaseModel):
    username: str
    password: str


@router.get("/status")
async def auth_status(request: Request) -> dict:
    user_mode = await has_registered_users()
    if user_mode:
        token = (
            request.headers.get("X-User-Token")
            or request.cookies.get("bigface_token")
            or request.query_params.get("token")
        )
        user = await resolve_user_by_token(token)
        return {
            "mode": "user",
            "required": True,
            "authenticated": user is not None,
            "user": {"id": user.id, "username": user.username} if user else None,
        }

    required = is_auth_enabled()
    if not required:
        return {"mode": "open", "required": False, "authenticated": True, "user": None}
    token = (
        request.headers.get("X-Access-Code")
        or request.cookies.get("bigface_code")
        or request.query_params.get("code")
    )
    return {
        "mode": "code",
        "required": True,
        "authenticated": check_access_code(token),
        "user": None,
    }


@router.post("/login")
async def user_login(payload: LoginPayload, response: Response) -> dict:
    uname = payload.username.strip()
    pwd = payload.password
    if not uname or not pwd:
        raise HTTPException(status_code=400, detail="请输入用户名和密码")

    conn = await get_db()
    try:
        cur = await conn.execute(
            "SELECT id, username, password_hash FROM users WHERE username = ?",
            (uname,),
        )
        row = await cur.fetchone()
        if not row or not verify_password(pwd, row["password_hash"]):
            raise HTTPException(status_code=401, detail="用户名或密码错误")

        token = secrets.token_urlsafe(32)
        await conn.execute(
            "INSERT INTO user_sessions (token, user_id) VALUES (?, ?)",
            (token, row["id"]),
        )
        await conn.commit()
    finally:
        await conn.close()

    response.set_cookie(
        key="bigface_token",
        value=token,
        httponly=True,
        samesite="lax",
        max_age=60 * 60 * 24 * 60,
    )
    return {"ok": True, "token": token, "user": {"id": row["id"], "username": row["username"]}}


@router.post("/logout")
async def user_logout(request: Request, response: Response) -> dict:
    token = (
        request.headers.get("X-User-Token")
        or request.cookies.get("bigface_token")
    )
    if token:
        conn = await get_db()
        try:
            await conn.execute("DELETE FROM user_sessions WHERE token = ?", (token,))
            await conn.commit()
        finally:
            await conn.close()
    response.delete_cookie("bigface_token")
    return {"ok": True}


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
