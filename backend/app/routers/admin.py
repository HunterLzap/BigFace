from __future__ import annotations

import secrets
import time
import uuid
from pathlib import Path
from typing import Literal

import edge_tts
import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field

from ..auth import admin_authenticated, hash_password, is_admin_auth_enabled, require_admin, verify_admin_password
from ..config import BASE_CONFIG
from ..db import ensure_user_progress, get_db, load_runtime_config
from ..levels import LANGUAGES, SLOTS_PER_LEVEL
from ..providers.asr_openai import OpenAICompatibleASR
from ..providers.llm_openai import OpenAICompatibleLLM
from ..providers.tts_edge import EdgeTTSProvider
from ..providers.tts_mimo import MiMoTTSProvider
from ..providers.tts_openai import OpenAICompatibleTTS
from ..services.avatar import delete_avatar_file
from ..services.quota import read_quota
from ..services.stats import read_activity_stats, admin_dashboard, admin_users, get_token_usage_stats
from ..services.topic_bank import get_topic_bank_summary

router = APIRouter(tags=["admin"])


class AdminVerifyPayload(BaseModel):
    password: str


class UpdateAdminSettingsPayload(BaseModel):
    wechat_app_id: str | None = None
    wechat_app_secret: str | None = None
    llm_base_url: str | None = None
    llm_api_key: str | None = None
    llm_model: str | None = None
    fallback_llm_base_url: str | None = None
    fallback_llm_api_key: str | None = None
    fallback_llm_model: str | None = None
    llm_max_concurrency: int | None = None
    global_daily_token_limit: int | None = None
    default_daily_turn_limit: int | None = None
    ad_unit_id: str | None = None
    ad_reward_turns: int | None = None
    ad_daily_max_views: int | None = None
    asr_base_url: str | None = None
    asr_api_key: str | None = None
    asr_model: str | None = None
    tts_provider: str | None = None
    tts_base_url: str | None = None
    tts_api_key: str | None = None
    tts_model: str | None = None
    tts_voice: str | None = None


class TestLLMPayload(BaseModel):
    target: Literal["primary", "fallback"] = "primary"
    base_url: str = ""
    api_key: str = ""
    model: str = ""


class TestASRPayload(BaseModel):
    base_url: str = ""
    api_key: str = ""
    model: str = ""


class TestTTSPayload(BaseModel):
    provider: str = "edge"
    base_url: str = ""
    api_key: str = ""
    model: str = ""
    voice: str = ""
    text: str = "Hello, this is a voice test."


class DetectVoicesPayload(BaseModel):
    provider: str = "edge"
    base_url: str = ""
    api_key: str = ""


class CreateUserPayload(BaseModel):
    username: str
    password: str


@router.get("/api/admin/auth/status")
async def admin_auth_status(request: Request) -> dict:
    return {"required": is_admin_auth_enabled(), "authenticated": await admin_authenticated(request)}


@router.post("/api/admin/auth/verify")
async def admin_verify(payload: AdminVerifyPayload, request: Request, response: Response) -> dict:
    verify_admin_password(request, payload.password)
    token = secrets.token_urlsafe(32)
    conn = await get_db()
    try:
        await conn.execute("DELETE FROM admin_sessions WHERE expires_at <= datetime('now')")
        await conn.execute("INSERT INTO admin_sessions(token, expires_at) VALUES (?, datetime('now','+14 days'))",
                           (token,))
        await conn.commit()
    finally:
        await conn.close()
    response.set_cookie(
        key="bigface_admin",
        value=token,
        httponly=True,
        secure=request.url.scheme == "https"
        or request.headers.get("X-Forwarded-Proto", "").split(",")[0].strip().lower() == "https",
        samesite="lax",
        max_age=60 * 60 * 24 * 14,
    )
    return {"ok": True}


@router.post("/api/admin/auth/logout")
async def admin_logout(request: Request, response: Response) -> dict:
    token = request.cookies.get("bigface_admin")
    if token:
        conn = await get_db()
        try:
            await conn.execute("DELETE FROM admin_sessions WHERE token = ?", (token,))
            await conn.commit()
        finally:
            await conn.close()
    response.delete_cookie("bigface_admin")
    return {"ok": True}


async def _get_admin_overview() -> dict:
    cfg = await load_runtime_config()
    usage = await get_token_usage_stats()
    conn = await get_db()
    try:
        await conn.execute("BEGIN")
        scur = await conn.execute("SELECT COUNT(*) AS cnt FROM sessions")
        sessions_count = int((await scur.fetchone())["cnt"])
        tcur = await conn.execute("SELECT COUNT(*) AS cnt FROM turns WHERE role = 'user'")
        user_turns_count = int((await tcur.fetchone())["cnt"])
        vcur = await conn.execute(
            "SELECT id, name, voice_ref, audio_path, created_at FROM cloned_voices ORDER BY created_at DESC"
        )
        voices = [dict(r) for r in await vcur.fetchall()]
        ucur = await conn.execute(
            """
            SELECT u.id, u.username, u.nickname, u.avatar_url, u.created_at,
                   CASE WHEN u.wechat_openid IS NOT NULL THEN 'wechat' ELSE 'password' END AS auth_type,
                   (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id) AS sessions_count
            FROM users u
            ORDER BY u.created_at DESC
            """
        )
        users = [dict(r) for r in await ucur.fetchall()]
        dashboard = await admin_dashboard(conn, cfg)
    finally:
        await conn.close()

    return {
        "dashboard": dashboard,
        "config": cfg.masked_dict(),
        "usage": {
            **usage,
            "sessions_count": sessions_count,
            "user_turns_count": user_turns_count,
        },
        "voices": voices,
        "users": users,
    }


@router.get("/api/admin/settings", dependencies=[Depends(require_admin)])
async def get_admin_settings() -> dict:
    return await _get_admin_overview()


@router.get("/api/admin/topics", dependencies=[Depends(require_admin)])
async def get_admin_topics() -> dict:
    return get_topic_bank_summary()


@router.get("/api/admin/logs", dependencies=[Depends(require_admin)])
async def get_admin_logs(kind: str = "", limit: int = 100) -> dict:
    conn = await get_db()
    try:
        if kind in {"llm", "asr", "tts"}:
            cur = await conn.execute(
                """
                SELECT id, kind, model, status, latency_ms, prompt_tokens, cached_tokens,
                       completion_tokens, finish_reason, detail, created_at
                FROM api_logs
                WHERE kind = ?
                ORDER BY id DESC
                LIMIT ?
                """,
                (kind, min(limit, 200)),
            )
        else:
            cur = await conn.execute(
                """
                SELECT id, kind, model, status, latency_ms, prompt_tokens, cached_tokens,
                       completion_tokens, finish_reason, detail, created_at
                FROM api_logs
                ORDER BY id DESC
                LIMIT ?
                """,
                (min(limit, 200),),
            )
        rows = [dict(r) for r in await cur.fetchall()]
        total_cur = await conn.execute("SELECT COUNT(*) AS cnt FROM api_logs")
        total = int((await total_cur.fetchone())["cnt"])
    finally:
        await conn.close()
    return {"total": total, "logs": rows}


@router.put("/api/admin/settings", dependencies=[Depends(require_admin)])
async def update_admin_settings(payload: UpdateAdminSettingsPayload) -> dict:
    updates = payload.model_dump(exclude_none=True)
    key_fields = {"fallback_llm_api_key", "wechat_app_secret", "llm_api_key", "asr_api_key", "tts_api_key"}

    conn = await get_db()
    try:
        for k, v in updates.items():
            val = str(v).strip()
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


@router.post("/api/admin/test/llm", dependencies=[Depends(require_admin)])
async def test_llm(payload: TestLLMPayload) -> dict:
    cfg = await load_runtime_config()
    if payload.target == "fallback":
        base_url = payload.base_url.strip() or cfg.fallback_llm_base_url.strip()
        api_key = payload.api_key.strip() or cfg.fallback_llm_api_key.strip()
        model = payload.model.strip() or cfg.fallback_llm_model.strip()
        if not base_url or not api_key or not model:
            raise HTTPException(status_code=400, detail="请填写备用模型的接口地址、模型与 API Key")
    else:
        base_url = payload.base_url.strip() or cfg.llm_base_url
        api_key = payload.api_key.strip() or cfg.llm_api_key
        model = payload.model.strip() or cfg.llm_model

    if not base_url or not api_key or not model:
        raise HTTPException(status_code=400, detail="请填写接口地址、模型与 API Key")

    llm = OpenAICompatibleLLM(base_url=base_url, api_key=api_key, model=model, timeout=20.0)
    t0 = time.perf_counter()
    try:
        reply, _ = await llm.complete(
            messages=[{"role": "user", "content": "Reply with OK only."}],
            temperature=0.0,
            max_tokens=128,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return {"ok": True, "latency_ms": elapsed_ms, "reply": reply[:80]}


@router.post("/api/admin/test/asr", dependencies=[Depends(require_admin)])
async def test_asr(payload: TestASRPayload) -> dict:
    cfg = await load_runtime_config()
    base_url = payload.base_url.strip() or cfg.asr_base_url
    api_key = payload.api_key.strip() or cfg.asr_api_key
    model = payload.model.strip() or cfg.asr_model

    if not base_url or not api_key or not model:
        raise HTTPException(status_code=400, detail="请填写接口地址、模型与 API Key")

    # Synthesize a tiny real English speech sample via free edge-tts so ASR returns a real transcript
    sample_audio = await EdgeTTSProvider().synthesize("Hello world.", "en", 3)
    asr = OpenAICompatibleASR(base_url=base_url, api_key=api_key, model=model, timeout=25.0)
    t0 = time.perf_counter()
    try:
        transcript = await asr.transcribe(sample_audio, "audio/mpeg", language="en")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return {"ok": True, "latency_ms": elapsed_ms, "transcript": transcript}


@router.post("/api/admin/test/tts", dependencies=[Depends(require_admin)])
async def test_tts(payload: TestTTSPayload):
    cfg = await load_runtime_config()
    provider = (payload.provider or cfg.tts_provider or "edge").lower()
    base_url = payload.base_url.strip() or cfg.tts_base_url
    api_key = payload.api_key.strip() or cfg.tts_api_key
    model = payload.model.strip() or cfg.tts_model
    voice = payload.voice.strip() or cfg.tts_voice

    # Pick matching language & sample text when testing a specific Edge voice
    v_lower = voice.lower()
    if v_lower.startswith("zh-"):
        lang_code, default_sample = "zh", "你好，这是一段语音试听测试。"
    elif v_lower.startswith("ja-"):
        lang_code, default_sample = "ja", "こんにちは、これは音声テストです。"
    elif v_lower.startswith("ko-"):
        lang_code, default_sample = "ko", "안녕하세요, 음성 테스트입니다."
    elif v_lower.startswith("fr-"):
        lang_code, default_sample = "fr", "Bonjour, ceci est un test vocal."
    elif v_lower.startswith("de-"):
        lang_code, default_sample = "de", "Hallo, das ist ein Sprachtest."
    elif v_lower.startswith("es-"):
        lang_code, default_sample = "es", "Hola, esta es una prueba de voz."
    else:
        lang_code, default_sample = "en", "Hello, this is a voice test."

    sample_text = default_sample if payload.text == "Hello, this is a voice test." else (payload.text.strip() or default_sample)

    try:
        if provider == "mimo":
            tts = MiMoTTSProvider(
                base_url=base_url,
                api_key=api_key,
                model=model,
                default_voice=voice or "mimo_default",
            )
            audio_bytes = await tts.synthesize(sample_text, lang_code, 3, voice_override=voice or None)
        elif provider == "openai":
            tts = OpenAICompatibleTTS(
                base_url=base_url,
                api_key=api_key,
                model=model,
                default_voice=voice or "alloy",
            )
            audio_bytes = await tts.synthesize(sample_text, lang_code, 3, voice_override=voice or None)
        else:
            # In admin TTS test, honor the exact selected Edge voice unconditionally
            chosen_edge = voice or "en-US-AvaMultilingualNeural"
            communicate = edge_tts.Communicate(text=sample_text, voice=chosen_edge)
            chunks: list[bytes] = []
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    chunks.append(chunk["data"])
            audio_bytes = b"".join(chunks)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if not audio_bytes:
        raise HTTPException(status_code=400, detail="未生成有效音频")
    return Response(content=audio_bytes, media_type="audio/mpeg")


@router.post("/api/admin/tts/voices", dependencies=[Depends(require_admin)])
async def detect_tts_voices(payload: DetectVoicesPayload) -> dict:
    """Auto-detect available voices for the selected TTS protocol + locally uploaded cloned voices."""
    cfg = await load_runtime_config()
    provider = (payload.provider or cfg.tts_provider or "edge").lower()
    base_url = (payload.base_url.strip() or cfg.tts_base_url).rstrip("/")
    api_key = payload.api_key.strip() or cfg.tts_api_key

    detected: list[dict[str, str]] = []

    # 1. Include locally uploaded cloned voices for external TTS protocols
    if provider != "edge":
        conn = await get_db()
        try:
            vcur = await conn.execute(
                "SELECT name, voice_ref FROM cloned_voices ORDER BY created_at DESC"
            )
            for row in await vcur.fetchall():
                detected.append(
                    {"id": row["voice_ref"], "label": f"[克隆] {row['name']}", "locale": "cloned"}
                )
        finally:
            await conn.close()

    # 2. Detect provider-native voices
    if provider == "edge":
        target_prefixes = ("en-", "ja-", "ko-", "fr-", "de-", "es-", "it-", "ru-", "pt-", "th-", "zh-")
        try:
            all_voices = await edge_tts.list_voices()
            for v in all_voices:
                short_name = v.get("ShortName", "")
                locale = v.get("Locale", "")
                gender = v.get("Gender", "")
                if any(locale.startswith(p) for p in target_prefixes):
                    detected.append(
                        {
                            "id": short_name,
                            "label": f"{short_name} · {gender}",
                            "locale": locale,
                        }
                    )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"检测 Edge 音色失败: {exc}")
    elif provider == "mimo":
        for v in ("mimo_default", "Mia", "Chloe", "Milo", "Dean", "冰糖", "茉莉", "苏打", "白桦"):
            detected.append({"id": v, "label": v, "locale": "preset"})
    else:
        # Try querying standard /audio/voices endpoint if gateway supports it
        remote_found = False
        if base_url and api_key:
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    resp = await client.get(
                        f"{base_url}/audio/voices",
                        headers={"Authorization": f"Bearer {api_key}"},
                    )
                    if resp.status_code == 200:
                        body = resp.json()
                        items = body if isinstance(body, list) else (body.get("voices") or body.get("data") or [])
                        for item in items:
                            if isinstance(item, str):
                                detected.append({"id": item, "label": item, "locale": "remote"})
                                remote_found = True
                            elif isinstance(item, dict):
                                vid = item.get("id") or item.get("uri") or item.get("voice") or item.get("name")
                                vname = item.get("name") or vid
                                if vid:
                                    detected.append({"id": str(vid), "label": str(vname), "locale": "remote"})
                                    remote_found = True
            except Exception:
                pass
        if not remote_found:
            for v in ("alloy", "echo", "fable", "onyx", "nova", "shimmer"):
                detected.append({"id": v, "label": v, "locale": "preset"})

    return {"voices": detected}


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


@router.post("/api/admin/users", dependencies=[Depends(require_admin)])
async def create_user_account(payload: CreateUserPayload) -> dict:
    uname = payload.username.strip()
    pwd = payload.password.strip()
    if len(uname) < 1 or len(pwd) < 4:
        raise HTTPException(status_code=400, detail="用户名不能为空且密码至少 4 位")

    user_id = f"u-{uuid.uuid4().hex[:10]}"
    conn = await get_db()
    try:
        existing = await (
            await conn.execute("SELECT id FROM users WHERE username = ?", (uname,))
        ).fetchone()
        if existing:
            raise HTTPException(status_code=400, detail="该用户名已存在")

        await conn.execute(
            "INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)",
            (user_id, uname, hash_password(pwd)),
        )
        await ensure_user_progress(conn, user_id)
        await conn.commit()
    finally:
        await conn.close()

    return await _get_admin_overview()


@router.delete("/api/admin/users/{user_id}", dependencies=[Depends(require_admin)])
async def delete_user_account(user_id: str) -> dict:
    old_avatar_url: str | None = None
    conn = await get_db()
    try:
        cur = await conn.execute("SELECT avatar_url FROM users WHERE id = ?", (user_id,))
        row = await cur.fetchone()
        if row:
            old_avatar_url = row["avatar_url"]
        await conn.execute("DELETE FROM saved_phrases WHERE user_id = ?", (user_id,))
        await conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        await conn.execute("DELETE FROM scenarios WHERE user_id = ? AND is_preset = 0", (user_id,))
        await conn.execute("DELETE FROM drill_mistakes WHERE user_id = ?", (user_id,))
        await conn.execute("DELETE FROM user_sessions WHERE user_id = ?", (user_id,))
        await conn.execute("DELETE FROM user_progress WHERE user_id = ?", (user_id,))
        await conn.execute("DELETE FROM ad_claim_tickets WHERE user_id = ?", (user_id,))
        await conn.execute("DELETE FROM daily_quota_grants WHERE user_id = ?", (user_id,))
        await conn.execute("DELETE FROM daily_user_activity WHERE user_id = ?", (user_id,))
        await conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        await conn.commit()
    finally:
        await conn.close()

    delete_avatar_file(old_avatar_url, owner_user_id=user_id)
    return await _get_admin_overview()


class UpdateUserPayload(BaseModel):
    status: Literal["active", "disabled"] | None = None
    daily_turn_limit: int | None = Field(default=None, ge=0, le=2**63 - 1, strict=True)
    reset_daily_limit: bool = False


@router.get("/api/admin/users", dependencies=[Depends(require_admin)])
async def list_admin_users(q: str = "", auth_type: str = "", status: str = "",
                           page: int = 1, page_size: int = 20) -> dict:
    cfg = await load_runtime_config()
    conn = await get_db()
    try:
        await conn.execute("BEGIN")
        return await admin_users(conn, cfg.default_daily_turn_limit, q, auth_type, status,
                                 max(1, page), max(1, min(100, page_size)))
    finally:
        await conn.close()


@router.get("/api/admin/users/{user_id}", dependencies=[Depends(require_admin)])
async def get_admin_user_detail(user_id: str) -> dict:
    cfg = await load_runtime_config()
    conn = await get_db()
    try:
        await conn.execute("BEGIN")
        user_result = await admin_users(conn, cfg.default_daily_turn_limit, user_id=user_id)
        if not user_result["items"]:
            raise HTTPException(status_code=404, detail="用户不存在")
        user_info = user_result["items"][0]
        user_info.update(await read_activity_stats(conn, user_id))
        quota = await read_quota(conn, user_id, cfg)

        pcur = await conn.execute(
            "SELECT language, current_level, completed_slots FROM user_progress WHERE user_id = ?",
            (user_id,),
        )
        progress_by_lang = {
            r["language"]: (int(r["current_level"]), int(r["completed_slots"]))
            for r in await pcur.fetchall()
        }
        slcur = await conn.execute(
            "SELECT DISTINCT language FROM sessions WHERE user_id = ?",
            (user_id,),
        )
        session_langs = {r["language"] for r in await slcur.fetchall()}

        ordered_codes = list(LANGUAGES.keys()) + sorted(
            (set(progress_by_lang) | session_langs) - set(LANGUAGES)
        )
        progress = []
        for code in ordered_codes:
            current_level, completed_slots = progress_by_lang.get(code, (1, 0))
            if current_level > 1 or completed_slots > 0 or code in session_langs:
                progress.append(
                    {
                        "code": code,
                        "name": LANGUAGES[code].name if code in LANGUAGES else code,
                        "current_level": current_level,
                        "completed_slots": completed_slots,
                        "slots_per_level": SLOTS_PER_LEVEL,
                    }
                )

        scur = await conn.execute(
            """
            SELECT s.id, s.scenario_title, s.language, s.level, s.mode, s.status,
                   (SELECT COUNT(*) FROM turns t WHERE t.session_id = s.id AND t.role = 'user') AS user_turns,
                   (s.prompt_tokens + s.completion_tokens) AS total_tokens,
                   s.started_at
            FROM sessions s
            WHERE s.user_id = ?
            ORDER BY s.started_at DESC, s.id DESC
            LIMIT 20
            """,
            (user_id,),
        )
        recent_sessions = [
            {
                "id": r["id"],
                "scenario_title": r["scenario_title"],
                "language": r["language"],
                "language_name": LANGUAGES[r["language"]].name if r["language"] in LANGUAGES else r["language"],
                "level": int(r["level"]),
                "mode": r["mode"],
                "status": r["status"],
                "user_turns": int(r["user_turns"]),
                "total_tokens": int(r["total_tokens"]),
                "started_at": r["started_at"],
            }
            for r in await scur.fetchall()
        ]
        return {
            "user": user_info,
            "quota": quota,
            "progress": progress,
            "recent_sessions": recent_sessions,
        }
    finally:
        await conn.close()


@router.patch("/api/admin/users/{user_id}", dependencies=[Depends(require_admin)])
async def update_user(user_id: str, payload: UpdateUserPayload) -> dict:
    cfg = await load_runtime_config()
    conn = await get_db()
    try:
        cur = await conn.execute("SELECT status FROM users WHERE id = ?", (user_id,))
        existing = await cur.fetchone()
        if not existing:
            raise HTTPException(404, "用户不存在")
        prev_status = existing["status"]

        await conn.execute("""
            UPDATE users SET status = COALESCE(?, status),
                daily_turn_limit = CASE WHEN ? THEN NULL ELSE COALESCE(?, daily_turn_limit) END
            WHERE id = ?
        """, (payload.status, payload.reset_daily_limit, payload.daily_turn_limit, user_id))
        if prev_status == "disabled" and payload.status == "active":
            await conn.execute("DELETE FROM user_sessions WHERE user_id = ?", (user_id,))
        result = await admin_users(conn, cfg.default_daily_turn_limit, user_id=user_id)
        await conn.commit()
        return {"ok": True, "user": result["items"][0]}
    finally:
        await conn.close()
