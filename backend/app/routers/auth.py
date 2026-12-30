from __future__ import annotations

import secrets
import uuid

import httpx

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from ..auth import (
    check_access_code,
    is_user_auth_mode,
    is_auth_enabled,
    resolve_user_by_token,
    serialize_user,
    verify_password,
)
from ..db import ensure_user_progress, get_db, load_runtime_config
from ..http_client import get_http_client

router = APIRouter(prefix="/api/auth", tags=["auth"])


class VerifyPayload(BaseModel):
    code: str


class WechatLoginPayload(BaseModel):
    code: str


class LoginPayload(BaseModel):
    username: str
    password: str


@router.get("/status")
async def auth_status(request: Request) -> dict:
    user_mode = await is_user_auth_mode()
    if user_mode:
        token = (
            request.headers.get("X-User-Token")
            or request.cookies.get("bigface_token")
            or request.query_params.get("token")
        )
        user = await resolve_user_by_token(token)
        if user and user.status == "disabled":
            return {"mode": "user", "required": True, "authenticated": False, "user": None, "disabled": True}
        return {
            "mode": "user",
            "required": True,
            "authenticated": user is not None,
            "user": serialize_user(user) if user else None,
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
            "SELECT id, username, password_hash, nickname, avatar_url FROM users WHERE username = ?",
            (uname,),
        )
        row = await cur.fetchone()
        if not row or not verify_password(pwd, row["password_hash"]):
            raise HTTPException(status_code=401, detail="用户名或密码错误")

        return await _create_session(conn, row, response)
    finally:
        await conn.close()


@router.post("/wechat")
async def wechat_login(payload: WechatLoginPayload, response: Response) -> dict:
    code = payload.code.strip()
    if not code:
        raise HTTPException(status_code=400, detail="缺少微信登录凭证")

    cfg = await load_runtime_config()
    if not cfg.wechat_app_id or not cfg.wechat_app_secret:
        raise HTTPException(status_code=503, detail="服务端尚未配置微信小程序登录凭证")

    try:
        result = await get_http_client().get(
            "https://api.weixin.qq.com/sns/jscode2session",
            params={
                "appid": cfg.wechat_app_id,
                "secret": cfg.wechat_app_secret,
                "js_code": code,
                "grant_type": "authorization_code",
            },
            timeout=10,
        )
        result.raise_for_status()
        data = result.json()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(status_code=502, detail="微信登录服务暂时不可用，请稍后重试") from None

    if isinstance(data, dict) and data.get("errcode") in (40029, 40163):
        raise HTTPException(status_code=401, detail="微信登录已失效，请重新登录")
    openid = data.get("openid") if isinstance(data, dict) else None
    if not isinstance(openid, str) or not openid.strip() or data.get("errcode", 0) != 0:
        raise HTTPException(status_code=502, detail="微信登录失败，请稍后重试")

    conn = await get_db()
    try:
        # Serialize first logins so concurrent requests reuse the same account.
        await conn.execute("BEGIN IMMEDIATE")
        cur = await conn.execute(
            "SELECT id, username, nickname, avatar_url FROM users WHERE wechat_openid = ?",
            (openid,),
        )
        row = await cur.fetchone()
        if not row:
            row = {
                "id": uuid.uuid4().hex[:12],
                "username": f"wx_{secrets.token_hex(4)}",
                "nickname": None,
                "avatar_url": None,
            }
            await conn.execute(
                "INSERT INTO users (id, username, password_hash, wechat_openid) VALUES (?, ?, '!wechat', ?)",
                (row["id"], row["username"], openid),
            )
            await ensure_user_progress(conn, row["id"])
        return await _create_session(conn, row, response)
    finally:
        await conn.close()


async def _create_session(conn, row, response: Response) -> dict:
    token = secrets.token_urlsafe(32)
    cursor = await conn.execute(
        "INSERT INTO user_sessions (token, user_id) SELECT ?, id FROM users WHERE id = ? AND status = 'active'",
        (token, row["id"]),
    )
    if not cursor.rowcount:
        raise HTTPException(status_code=403, detail="该账号已被停用")
    await conn.commit()
    response.set_cookie(
        key="bigface_token",
        value=token,
        httponly=True,
        samesite="lax",
        max_age=60 * 60 * 24 * 60,
    )
    return {
        "ok": True,
        "token": token,
        "user": {
            "id": row["id"],
            "username": row["username"],
            "nickname": row["nickname"],
            "avatar_url": row["avatar_url"],
        },
    }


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
