from __future__ import annotations

import re
from pathlib import Path

from ..config import BASE_CONFIG

MAX_AVATAR_BYTES = 2 * 1024 * 1024
AVATAR_FILENAME_RE = re.compile(r"^[a-zA-Z0-9_-]+\.(png|jpg|webp)$")
AVATAR_URL_RE = re.compile(r"^/api/avatars/([a-zA-Z0-9_-]+\.(?:png|jpg|webp))$")
AVATAR_MEDIA_TYPES = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "webp": "image/webp",
}


def get_avatars_dir() -> Path:
    return Path(BASE_CONFIG.db_path).parent / "avatars"


def detect_image_ext(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def is_owned_avatar_url(avatar_url: str, user_id: str) -> bool:
    match = AVATAR_URL_RE.fullmatch(avatar_url.strip())
    if not match:
        return False
    filename = match.group(1)
    if not filename.startswith(f"{user_id}_"):
        return False
    return (get_avatars_dir() / filename).is_file()


def delete_avatar_file(avatar_url: str | None, owner_user_id: str | None = None) -> None:
    if not avatar_url:
        return
    match = AVATAR_URL_RE.fullmatch(avatar_url.strip())
    if not match:
        return
    filename = match.group(1)
    if owner_user_id is not None and not filename.startswith(f"{owner_user_id}_"):
        return
    try:
        (get_avatars_dir() / filename).unlink(missing_ok=True)
    except OSError:
        pass
