from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..auth import resolve_ws_user
from ..db import get_db, load_runtime_config
from ..engines import build_voice_engine
from ..levels import build_system_prompt, get_opening_line

router = APIRouter(tags=["call"])


async def _load_session_context(session_id: str) -> tuple[dict, str, str | None, list[dict]]:
    conn = await get_db()
    try:
        cur = await conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
        session = await cur.fetchone()
        if not session:
            raise KeyError("会话不存在")

        scenario_prompt = f"Have a natural conversation about: {session['scenario_title']}."
        preset_opening: str | None = None
        if session["scenario_id"]:
            scur = await conn.execute(
                "SELECT system_prompt, opening_line FROM scenarios WHERE id = ?",
                (session["scenario_id"],),
            )
            srow = await scur.fetchone()
            if srow:
                scenario_prompt = srow["system_prompt"]
                preset_opening = srow["opening_line"]

        tcur = await conn.execute(
            "SELECT turn_index, role, transcript FROM turns WHERE session_id = ? ORDER BY turn_index ASC",
            (session_id,),
        )
        turns = [dict(r) for r in await tcur.fetchall()]
        return dict(session), scenario_prompt, preset_opening, turns
    finally:
        await conn.close()


async def _save_turn(session_id: str, turn_index: int, role: str, transcript: str) -> None:
    conn = await get_db()
    try:
        await conn.execute(
            """
            INSERT INTO turns (session_id, turn_index, role, transcript)
            VALUES (?, ?, ?, ?)
            """,
            (session_id, turn_index, role, transcript),
        )
        await conn.commit()
    finally:
        await conn.close()


async def _add_session_usage(session_id: str, prompt_tokens: int, cached_tokens: int, completion_tokens: int) -> None:
    if not (prompt_tokens or cached_tokens or completion_tokens):
        return
    conn = await get_db()
    try:
        await conn.execute(
            """
            UPDATE sessions
            SET prompt_tokens = prompt_tokens + ?,
                cached_tokens = cached_tokens + ?,
                completion_tokens = completion_tokens + ?
            WHERE id = ?
            """,
            (prompt_tokens, cached_tokens, completion_tokens, session_id),
        )
        await conn.commit()
    finally:
        await conn.close()


async def _mark_session_ended(session_id: str) -> None:
    conn = await get_db()
    try:
        await conn.execute(
            "UPDATE sessions SET status = 'ended', ended_at = COALESCE(ended_at, datetime('now')) WHERE id = ?",
            (session_id,),
        )
        await conn.commit()
    finally:
        await conn.close()


@router.websocket("/ws/call/{session_id}")
async def call_websocket(websocket: WebSocket, session_id: str) -> None:
    ws_user = await resolve_ws_user(websocket)
    if not ws_user:
        await websocket.close(code=4401)
        return

    await websocket.accept()
    try:
        session, scenario_prompt, preset_opening, turns = await _load_session_context(session_id)
    except KeyError:
        await websocket.send_json({"type": "error", "message": "会话不存在"})
        await websocket.close(code=4404)
        return
    if session.get("user_id", "default") != ws_user.id:
        await websocket.close(code=4403)
        return

    cfg = await load_runtime_config()
    client_voice = (websocket.query_params.get("voice") or "").strip()
    engine = build_voice_engine(cfg)
    system_prompt = build_system_prompt(
        language_code=session["language"],
        level=session["level"],
        scenario_prompt=scenario_prompt,
        mode=session["mode"],
    )
    history: list[dict[str, str]] = [
        {"role": t["role"], "content": t["transcript"]} for t in turns
    ]
    next_turn_index = (turns[-1]["turn_index"] + 1) if turns else 0

    # Send opening greeting on fresh session, or restore latest assistant sentence on reconnect
    if not turns:
        opening_text = get_opening_line(
            language_code=session["language"],
            level=session["level"],
            scenario_title=session["scenario_title"],
            mode=session["mode"],
            preset_opening=preset_opening,
        )
        turn_idx = next_turn_index
        next_turn_index += 1
        await _save_turn(session_id, turn_idx, "assistant", opening_text)
        history.append({"role": "assistant", "content": opening_text})

        await websocket.send_json(
            {"type": "assistant_turn_start", "turn_index": turn_idx, "text": opening_text}
        )
        try:
            await websocket.send_json({"type": "state", "state": "speaking"})
            audio = await engine.synthesize_opening(
                opening_text=opening_text,
                language=session["language"],
                level=session["level"],
                voice_override=client_voice or cfg.tts_voice,
            )
            if audio:
                await websocket.send_bytes(audio)
        except Exception as exc:
            await websocket.send_json({"type": "error", "message": f"开场语音合成失败: {exc}"})
        await websocket.send_json({"type": "turn_done", "turn_index": turn_idx, "text": opening_text})
        await websocket.send_json({"type": "state", "state": "idle"})
    else:
        last_assistant = next((t for t in reversed(turns) if t["role"] == "assistant"), None)
        await websocket.send_json(
            {
                "type": "reconnected",
                "last_turn_index": last_assistant["turn_index"] if last_assistant else None,
                "last_text": last_assistant["transcript"] if last_assistant else "",
            }
        )
        await websocket.send_json({"type": "state", "state": "idle"})

    pending_mime = "audio/webm"
    active_task: asyncio.Task | None = None

    async def run_turn(audio_bytes: bytes | None, mime_type: str, text_input: str | None) -> None:
        nonlocal next_turn_index
        user_turn_index: int | None = None
        assistant_turn_index: int | None = None
        reply_acc = ""

        # Reload runtime config per turn so hot-swapped settings apply immediately
        live_cfg = await load_runtime_config()
        live_engine = build_voice_engine(live_cfg)

        try:
            if audio_bytes is not None:
                stream = live_engine.process_user_audio(
                    audio_bytes=audio_bytes,
                    mime_type=mime_type,
                    system_prompt=system_prompt,
                    history=history,
                    language=session["language"],
                    level=session["level"],
                    voice_override=client_voice or live_cfg.tts_voice,
                )
            else:
                stream = live_engine.process_user_text(
                    user_text=text_input or "",
                    system_prompt=system_prompt,
                    history=history,
                    language=session["language"],
                    level=session["level"],
                    voice_override=client_voice or live_cfg.tts_voice,
                )

            async for ev in stream:
                if ev.kind == "state":
                    await websocket.send_json({"type": "state", "state": ev.state})
                elif ev.kind == "user_transcript":
                    user_turn_index = next_turn_index
                    next_turn_index += 1
                    await _save_turn(session_id, user_turn_index, "user", ev.text)
                    history.append({"role": "user", "content": ev.text})
                    await websocket.send_json(
                        {"type": "user_transcript", "turn_index": user_turn_index, "text": ev.text}
                    )
                    assistant_turn_index = next_turn_index
                    next_turn_index += 1
                    await websocket.send_json(
                        {"type": "assistant_turn_start", "turn_index": assistant_turn_index, "text": ""}
                    )
                elif ev.kind == "transcript_delta":
                    reply_acc += ev.text
                    await websocket.send_json(
                        {"type": "transcript_delta", "turn_index": assistant_turn_index, "delta": ev.text}
                    )
                elif ev.kind == "audio_chunk":
                    await websocket.send_bytes(ev.audio)
                elif ev.kind == "turn_done":
                    final_text = ev.text or reply_acc.strip()
                    await _add_session_usage(
                        session_id,
                        ev.usage.prompt_tokens,
                        ev.usage.cached_tokens,
                        ev.usage.completion_tokens,
                    )
                    if not final_text:
                        await websocket.send_json(
                            {"type": "error", "message": "模型未返回回复内容，请在控制台检查模型设置"}
                        )
                        continue
                    if assistant_turn_index is not None:
                        await _save_turn(session_id, assistant_turn_index, "assistant", final_text)
                        history.append({"role": "assistant", "content": final_text})
                    await websocket.send_json(
                        {"type": "turn_done", "turn_index": assistant_turn_index, "text": final_text}
                    )
                elif ev.kind == "error":
                    await websocket.send_json({"type": "error", "message": ev.text})
        except asyncio.CancelledError:
            await websocket.send_json({"type": "state", "state": "idle"})
            raise
        except Exception as exc:
            await websocket.send_json({"type": "error", "message": str(exc)})
            await websocket.send_json({"type": "state", "state": "idle"})

    try:
        while True:
            msg = await websocket.receive()
            if msg["type"] == "websocket.disconnect":
                break

            if msg.get("text") is not None:
                try:
                    data = json.loads(msg["text"])
                except json.JSONDecodeError:
                    continue
                mtype = data.get("type")
                if mtype == "audio_meta":
                    pending_mime = data.get("mime_type") or "audio/webm"
                elif mtype == "text_commit":
                    if active_task and not active_task.done():
                        active_task.cancel()
                    active_task = asyncio.create_task(run_turn(None, "", data.get("text") or ""))
                elif mtype == "switch_topic":
                    if session["mode"] == "exam":
                        continue
                    if active_task and not active_task.done():
                        active_task.cancel()
                    active_task = asyncio.create_task(
                        run_turn(
                            None,
                            "",
                            "Let's switch to a completely different, fun everyday topic. Ask me a fresh opening question!",
                        )
                    )
                elif mtype == "interrupt":
                    if active_task and not active_task.done():
                        active_task.cancel()
                    await websocket.send_json({"type": "state", "state": "idle"})
                elif mtype == "end_call":
                    if active_task and not active_task.done():
                        active_task.cancel()
                    await _mark_session_ended(session_id)
                    await websocket.send_json({"type": "call_ended", "session_id": session_id})
                    break
            elif msg.get("bytes") is not None:
                audio_bytes = msg["bytes"]
                if not audio_bytes:
                    continue
                if active_task and not active_task.done():
                    active_task.cancel()
                active_task = asyncio.create_task(run_turn(audio_bytes, pending_mime, None))
    except WebSocketDisconnect:
        pass
    finally:
        if active_task and not active_task.done():
            active_task.cancel()
