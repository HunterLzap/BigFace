from __future__ import annotations

from fastapi import HTTPException, Request, WebSocket

from .config import BASE_CONFIG


def is_auth_enabled() -> bool:
    return bool(BASE_CONFIG.access_code)


def check_access_code(candidate: str | None) -> bool:
    if not BASE_CONFIG.access_code:
        return True
    return bool(candidate) and candidate.strip() == BASE_CONFIG.access_code


async def require_access(request: Request) -> None:
    if not is_auth_enabled():
        return
    token = (
        request.headers.get("X-Access-Code")
        or request.cookies.get("bigface_code")
        or request.query_params.get("code")
    )
    if not check_access_code(token):
        raise HTTPException(status_code=401, detail="访问口令无效")


def check_ws_access(websocket: WebSocket) -> bool:
    if not is_auth_enabled():
        return True
    token = (
        websocket.query_params.get("code")
        or websocket.cookies.get("bigface_code")
        or websocket.headers.get("X-Access-Code")
    )
    return check_access_code(token)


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
        raise HTTPException(status_code=401, detail="管理员口令无效")
