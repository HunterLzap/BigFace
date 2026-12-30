from __future__ import annotations

import hashlib
import hmac
import secrets
from dataclasses import dataclass

from fastapi import HTTPException, Request, WebSocket

from .config import BASE_CONFIG
from .db import get_db, load_runtime_config


@dataclass(frozen=True)
class AuthUser:
    id: str
    username: str
    status: str = "active"
    nickname: str | None = None
    avatar_url: str | None = None


def serialize_user(user: AuthUser) -> dict[str, str | None]:
    return {
        "id": user.id,
        "username": user.username,
        "nickname": user.nickname,
        "avatar_url": user.avatar_url,
    }


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    if "$" not in stored_hash:
        return False
    salt, expected_hex = stored_hash.split("$", 1)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return hmac.compare_digest(dk.hex(), expected_hex)


def is_auth_enabled() -> bool:
    return bool(BASE_CONFIG.access_code)


def check_access_code(candidate: str | None) -> bool:
    if not BASE_CONFIG.access_code:
        return True
    return bool(candidate) and candidate.strip() == BASE_CONFIG.access_code


async def has_registered_users(db_path: str | None = None) -> bool:
    conn = await get_db(db_path)
    try:
        cur = await conn.execute("SELECT EXISTS(SELECT 1 FROM users) AS cnt")
        return int((await cur.fetchone())["cnt"]) > 0
    finally:
        await conn.close()


async def is_user_auth_mode(db_path: str | None = None) -> bool:
    if await has_registered_users(db_path):
        return True
    cfg = await load_runtime_config(db_path)
    return bool(cfg.wechat_app_id and cfg.wechat_app_secret)


async def resolve_user_by_token(token: str | None, db_path: str | None = None) -> AuthUser | None:
    if not token:
        return None
    conn = await get_db(db_path)
    try:
        cur = await conn.execute(
            """
            SELECT u.id, u.username, u.status, u.nickname, u.avatar_url
            FROM user_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ?
            """,
            (token.strip(),),
        )
        row = await cur.fetchone()
        if not row:
            return None
        return AuthUser(
            id=row["id"],
            username=row["username"],
            status=row["status"],
            nickname=row["nickname"],
            avatar_url=row["avatar_url"],
        )
    finally:
        await conn.close()


async def get_optional_user(request: Request) -> AuthUser | None:
    try:
        return await get_current_user(request)
    except HTTPException as exc:
        if exc.status_code not in (401, 403):
            raise
        return None


async def get_current_user(request: Request) -> AuthUser:
    """
    Require a user session when accounts exist or WeChat login is configured.
    Otherwise fall back cleanly to optional APP_ACCESS_CODE + 'default' user.
    """
    if await is_user_auth_mode():
        token = (
            request.headers.get("X-User-Token")
            or request.cookies.get("bigface_token")
            or request.query_params.get("token")
        )
        user = await resolve_user_by_token(token)
        if not user:
            raise HTTPException(status_code=401, detail="请先登录账号")
        if user.status == "disabled":
            raise HTTPException(status_code=403, detail="该账号已被停用")
        return user

    if is_auth_enabled():
        code = (
            request.headers.get("X-Access-Code")
            or request.cookies.get("bigface_code")
            or request.query_params.get("code")
        )
        if not check_access_code(code):
            raise HTTPException(status_code=401, detail="访问口令无效")
    return AuthUser(id="default", username="default")


async def resolve_ws_user(websocket: WebSocket) -> AuthUser | None:
    if await is_user_auth_mode():
        token = (
            websocket.query_params.get("token")
            or websocket.cookies.get("bigface_token")
            or websocket.headers.get("X-User-Token")
        )
        return await resolve_user_by_token(token)

    if is_auth_enabled():
        code = (
            websocket.query_params.get("code")
            or websocket.cookies.get("bigface_code")
            or websocket.headers.get("X-Access-Code")
        )
        if not check_access_code(code):
            return None
    return AuthUser(id="default", username="default")


def get_admin_secret() -> str:
    return BASE_CONFIG.admin_password or BASE_CONFIG.access_code


def is_admin_auth_enabled() -> bool:
    return bool(get_admin_secret())


def check_admin_secret(candidate: str | None) -> bool:
    secret = get_admin_secret()
    if not secret:
        return True
    return bool(candidate) and candidate.strip() == secret


async def require_admin(request: Request) -> None:
    if not is_admin_auth_enabled():
        return
    token = (
        request.headers.get("X-Admin-Password")
        or request.cookies.get("bigface_admin")
        or request.query_params.get("admin_key")
    )
    if not check_admin_secret(token):
        raise HTTPException(status_code=401, detail="管理口令无效")
