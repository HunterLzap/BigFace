from __future__ import annotations

import asyncio
import json
import re

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..auth import resolve_ws_user
from ..config import RuntimeConfig
from ..db import get_db, load_runtime_config
from ..engines import build_voice_engine
from ..engines.cascaded import CascadedEngine
from ..levels import LANGUAGES, build_system_prompt, get_opening_line
from ..providers.base import LLMProvider, TokenUsage
from ..services.quota import get_user_quota, is_global_token_budget_exceeded, read_quota, touch_user_active
from ..services.topic_bank import format_topic_for_roleplay, get_topic_by_id, is_random_topic_request, pick_topic

router = APIRouter(tags=["call"])

TOPIC_ASK_OPENING_ZH = "今天想要沟通什么？"


def _extract_json_obj(raw_text: str) -> dict:
    text = raw_text.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if len(lines) >= 3:
            text = "\n".join(lines[1:-1]).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]
    return json.loads(text)


async def _propose_topic(
    llm: LLMProvider,
    user_text: str,
    language_code: str,
    level: int,
) -> tuple[str, str, str, TokenUsage]:
    lang = LANGUAGES.get(language_code, LANGUAGES["en"])
    messages = [
        {
            "role": "system",
            "content": (
                f"You help a Chinese learner set up a {lang.name} ({lang.native_name}) L{level} speaking practice scenario.\n"
                "Based on what the learner wants to talk about, output ONLY valid JSON:\n"
                "{\n"
                '  "topic_title": "简短中文主题名（4到10个字，如：咖啡店点单、酒店办理入住、面试自我介绍）",\n'
                '  "scenario_prompt": "One concise English sentence describing the roleplay scenario and your role as the speaking partner.",\n'
                '  "confirm_zh": "一句自然亲切的中文确认，简述你要扮演的场景并向用户确认是否想体验这个场景（不超过40字）"\n'
                "}"
            ),
        },
        {"role": "user", "content": user_text},
    ]
    raw, usage = await llm.complete(messages, temperature=0.3, max_tokens=260, json_mode=True)
    try:
        data = _extract_json_obj(raw)
        title = (data.get("topic_title") or "").strip()[:24] or user_text.strip()[:12] or "自由对话"
        prompt = (data.get("scenario_prompt") or "").strip() or f"Have a natural roleplay conversation about: {title}."
        confirm_zh = (data.get("confirm_zh") or "").strip() or f"好的，你是想体验「{title}」这个场景，由我陪你用{lang.name}练习吗？"
        return title, prompt, confirm_zh, usage
    except Exception:
        title = user_text.strip()[:12] or "自由对话"
        prompt = f"Have a natural roleplay conversation about: {user_text.strip()}."
        confirm_zh = f"好的，你是想体验「{title}」这个场景，由我陪你用{lang.name}练习吗？"
        return title, prompt, confirm_zh, usage


async def _confirm_or_revise_topic(
    llm: LLMProvider,
    user_text: str,
    current_title: str,
    current_prompt: str,
    language_code: str,
    level: int,
) -> tuple[bool, str, str, str, TokenUsage]:
    lang = LANGUAGES.get(language_code, LANGUAGES["en"])
    messages = [
        {
            "role": "system",
            "content": (
                f"You just asked the learner in Chinese to confirm practicing the {lang.name} (L{level}) scenario:\n"
                f"Title: {current_title}\n"
                f"Scenario: {current_prompt}\n"
                "Decide whether the learner is confirming to start (e.g. 是的/对/好的/可以/开始吧/yes/ok) "
                "or wants to change/adjust the topic.\n"
                "Output ONLY valid JSON:\n"
                "{\n"
                '  "confirmed": true or false,\n'
                '  "topic_title": "若修改则返回新的4到10字中文主题名，否则保持原标题",\n'
                '  "scenario_prompt": "Updated concise English scenario prompt if revised, otherwise keep original",\n'
                '  "confirm_zh": "仅当 confirmed 为 false 时，用一句自然简短的中文再次向用户确认调整后的场景（不超过40字）；confirmed 为 true 时留空"\n'
                "}"
            ),
        },
        {"role": "user", "content": user_text},
    ]
    raw, usage = await llm.complete(messages, temperature=0.2, max_tokens=260, json_mode=True)
    try:
        data = _extract_json_obj(raw)
        confirmed = bool(data.get("confirmed"))
        title = (data.get("topic_title") or "").strip()[:24] or current_title
        prompt = (data.get("scenario_prompt") or "").strip() or current_prompt
        confirm_zh = (data.get("confirm_zh") or "").strip() or f"明白了，那我们换成「{title}」这个场景，可以吗？"
        return confirmed, title, prompt, confirm_zh, usage
    except Exception:
        return True, current_title, current_prompt, "", usage


async def _recent_titles(user_id: str, session_id: str) -> set[str]:
    conn = await get_db()
    try:
        cur = await conn.execute(
            """SELECT scenario_title FROM sessions WHERE user_id = ? AND id != ?
               ORDER BY started_at DESC, rowid DESC LIMIT 20""",
            (user_id, session_id),
        )
        return {row["scenario_title"] for row in await cur.fetchall()}
    finally:
        await conn.close()


async def _update_session_topic(
    session_id: str,
    scenario_title: str,
    scenario_prompt: str,
    setup_stage: str,
    topic_id: str | None = None,
) -> None:
    conn = await get_db()
    try:
        await conn.execute(
            """
            UPDATE sessions
            SET scenario_title = ?, scenario_prompt = ?, setup_stage = ?, topic_id = ?
            WHERE id = ?
            """,
            (scenario_title, scenario_prompt, setup_stage, topic_id, session_id),
        )
        await conn.commit()
    finally:
        await conn.close()


async def _load_session_context(session_id: str) -> tuple[dict, str, str | None, list[dict]]:
    conn = await get_db()
    try:
        cur = await conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
        session = await cur.fetchone()
        if not session:
            raise KeyError("会话不存在")

        scenario_prompt = session["scenario_prompt"] or f"Have a natural conversation about: {session['scenario_title']}."
        preset_opening: str | None = None
        if session["scenario_id"]:
            scur = await conn.execute(
                "SELECT system_prompt, opening_line FROM scenarios WHERE id = ? AND (is_preset = 1 OR user_id = ?)",
                (session["scenario_id"], session["user_id"]),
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


async def _save_turn(session_id: str, turn_index: int, role: str, transcript: str,
                     user_id: str | None = None, cfg: RuntimeConfig | None = None) -> dict | None:
    conn = await get_db()
    try:
        if role == "user":
            assert user_id is not None and cfg is not None
            # Concurrent sockets can both pass the pre-ASR check. Serialize the final debit.
            await conn.execute("BEGIN IMMEDIATE")
            quota = await read_quota(conn, user_id, cfg)
            if not quota["remaining"]:
                return quota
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
    if ws_user.status == "disabled":
        await websocket.close(code=4403)
        return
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
    setup_stage: str = session.get("setup_stage") or "active"
    scenario_title: str = session["scenario_title"]
    topic_id = session["topic_id"]
    bank_topic = get_topic_by_id(topic_id) if topic_id else None
    if bank_topic:
        _, scenario_prompt, _, preset_opening = format_topic_for_roleplay(bank_topic)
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

    pending_ai_opening = (preset_opening or "") if setup_stage == "confirm_topic" else ""
    offered_titles = {scenario_title}

    async def send_assistant_turn(text: str, tts_engine, *, opening: bool = False) -> None:
        nonlocal next_turn_index
        turn_idx = next_turn_index
        next_turn_index += 1
        await _save_turn(session_id, turn_idx, "assistant", text)
        if opening:
            history.append({"role": "assistant", "content": text})
        await websocket.send_json(
            {"type": "assistant_turn_start", "turn_index": turn_idx, "text": text}
        )
        try:
            await websocket.send_json({"type": "state", "state": "speaking"})
            audio = await tts_engine.synthesize_opening(
                opening_text=text,
                language=session["language"] if opening else "zh",
                level=session["level"],
                voice_override=client_voice or cfg.tts_voice,
            )
            if audio:
                await websocket.send_bytes(audio)
        except Exception as exc:
            await websocket.send_json({"type": "error", "message": f"语音合成失败: {exc}"})
        await websocket.send_json({"type": "turn_done", "turn_index": turn_idx, "text": text})
        await websocket.send_json({"type": "state", "state": "idle"})

    # Send opening greeting on fresh session, or restore latest assistant sentence on reconnect
    if bank_topic and setup_stage == "active" and preset_opening and not any(t["role"] == "assistant" for t in turns):
        await send_assistant_turn(preset_opening, engine, opening=True)
    elif not turns:
        if setup_stage == "ask_topic":
            await send_assistant_turn(TOPIC_ASK_OPENING_ZH, engine)
        else:
            opening_text = get_opening_line(
                language_code=session["language"],
                level=session["level"],
                scenario_title=scenario_title,
                mode=session["mode"],
                preset_opening=preset_opening,
            )
            await send_assistant_turn(opening_text, engine, opening=True)
    else:
        last_assistant = next((t for t in reversed(turns) if t["role"] == "assistant"), None)
        await websocket.send_json({"type": "session_meta", "scenario_title": scenario_title})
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

    async def send_exhausted(quota: dict) -> None:
        await websocket.send_json({"type": "quota_exceeded", "message": "今日对话额度已用完", "quota": quota})
        await websocket.send_json({"type": "state", "state": "idle"})

    async def run_turn(audio_bytes: bytes | None, mime_type: str, text_input: str | None) -> None:
        nonlocal next_turn_index, setup_stage, scenario_title, scenario_prompt, system_prompt
        nonlocal pending_ai_opening, topic_id
        user_turn_index: int | None = None
        assistant_turn_index: int | None = None
        reply_acc = ""

        # Reload runtime config per turn so hot-swapped settings apply immediately
        try:
            live_cfg = await load_runtime_config()
            if await is_global_token_budget_exceeded(live_cfg):
                await websocket.send_json({"type": "error", "code": "GLOBAL_BUDGET_EXCEEDED",
                                           "message": "今日系统对话额度已达上限，可先查看本次复盘"})
                await websocket.send_json({"type": "state", "state": "idle"})
                return
            quota = await get_user_quota(ws_user.id, live_cfg)
            if not quota["unlimited"] and quota["remaining"] <= 0:
                return await send_exhausted(quota)
            await touch_user_active(ws_user.id)
            live_engine = build_voice_engine(live_cfg)
            # Two-stage Chinese topic negotiation before switching to target language
            if setup_stage in ("ask_topic", "confirm_topic") and isinstance(live_engine, CascadedEngine):
                await websocket.send_json({"type": "state", "state": "thinking"})
                if audio_bytes is not None:
                    user_text = await live_engine.asr.transcribe(audio_bytes, mime_type, language="zh")
                    if not user_text:
                        await websocket.send_json({"type": "error", "message": "没有听清，请再说一次"})
                        await websocket.send_json({"type": "state", "state": "idle"})
                        return
                else:
                    user_text = (text_input or "").strip()
                    if not user_text:
                        await websocket.send_json({"type": "state", "state": "idle"})
                        return

                user_turn_index = next_turn_index
                blocked = await _save_turn(session_id, user_turn_index, "user", user_text, ws_user.id, live_cfg)
                if blocked:
                    return await send_exhausted(blocked)
                next_turn_index += 1
                await websocket.send_json(
                    {"type": "user_transcript", "turn_index": user_turn_index, "text": user_text}
                )

                asking = setup_stage == "ask_topic"
                topic = None
                if asking or is_random_topic_request(user_text) or user_text.startswith(("换", "改成")):
                    recent = await _recent_titles(ws_user.id, session_id)
                    topic = await asyncio.to_thread(
                        pick_topic, session["language"], session["level"], user_text, recent | offered_titles
                    )
                    if topic and topic["title_zh"] == scenario_title and not asking:
                        topic = None

                confirmed = False
                if topic:
                    topic_id = topic["id"]
                    scenario_title, scenario_prompt, confirm_zh, pending_ai_opening = format_topic_for_roleplay(topic)
                elif asking:
                    pending_ai_opening = ""
                    topic_id = None
                    scenario_title, scenario_prompt, confirm_zh, usage = await _propose_topic(
                        live_engine.llm, user_text, session["language"], session["level"]
                    )
                    await _add_session_usage(
                        session_id, usage.prompt_tokens, usage.cached_tokens, usage.completion_tokens
                    )
                elif pending_ai_opening and re.fullmatch(
                    r"(?:是的?|对的?|好[的啊呀]?|可以|没问题|行|开始|好的开始|yes|ok)(?:吧)?[，。！.! ]*",
                    user_text, re.IGNORECASE,
                ):
                    confirmed = True
                else:
                    confirmed, new_title, new_prompt, confirm_zh, usage = await _confirm_or_revise_topic(
                        live_engine.llm, user_text, scenario_title, scenario_prompt,
                        session["language"], session["level"],
                    )
                    await _add_session_usage(
                        session_id, usage.prompt_tokens, usage.cached_tokens, usage.completion_tokens
                    )
                    if not confirmed or not pending_ai_opening:
                        pending_ai_opening = ""
                        topic_id = None
                        scenario_title, scenario_prompt = new_title, new_prompt

                if not confirmed:
                    offered_titles.add(scenario_title)
                    setup_stage = "confirm_topic"
                    await _update_session_topic(session_id, scenario_title, scenario_prompt, setup_stage, topic_id)
                    await websocket.send_json({"type": "session_meta", "scenario_title": scenario_title})
                    await send_assistant_turn(confirm_zh, live_engine)
                    return

                # Confirmed -> transition to target-language roleplay immediately
                setup_stage = "active"
                await _update_session_topic(session_id, scenario_title, scenario_prompt, "active", topic_id)
                await websocket.send_json({"type": "session_meta", "scenario_title": scenario_title})
                system_prompt = build_system_prompt(
                    language_code=session["language"],
                    level=session["level"],
                    scenario_prompt=scenario_prompt,
                    mode=session["mode"],
                )
                # Start clean target-language history so Chinese negotiation doesn't leak into target-language turns
                history.clear()
                if pending_ai_opening:
                    await send_assistant_turn(pending_ai_opening, live_engine, opening=True)
                    pending_ai_opening = ""
                    return
                lang = LANGUAGES.get(session["language"], LANGUAGES["en"])
                start_directive = (
                    f"The learner confirmed the scenario ({scenario_title}: {scenario_prompt}). "
                    f"Begin the roleplay right now in {lang.native_name} with a warm, natural opening "
                    f"and guide the learner into the conversation."
                )
                assistant_turn_index = next_turn_index
                next_turn_index += 1
                await websocket.send_json(
                    {"type": "assistant_turn_start", "turn_index": assistant_turn_index, "text": ""}
                )
                stream = live_engine._stream_llm_and_tts(
                    user_text=start_directive,
                    system_prompt=system_prompt,
                    history=[],
                    language=session["language"],
                    level=session["level"],
                    voice_override=client_voice or live_cfg.tts_voice,
                )
            elif audio_bytes is not None:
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
                    blocked = await _save_turn(session_id, user_turn_index, "user", ev.text, ws_user.id, live_cfg)
                    if blocked:
                        return await send_exhausted(blocked)
                    next_turn_index += 1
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

            if ws_user.id != "default":
                live_user = await resolve_ws_user(websocket)
                if not live_user or live_user.id != ws_user.id or live_user.status != "active":
                    await websocket.close(code=4403)
                    return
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
                    pending_ai_opening = ""
                    topic_id = None
                    setup_stage = "ask_topic"
                    await _update_session_topic(session_id, scenario_title, scenario_prompt, "ask_topic")
                    live_cfg = await load_runtime_config()
                    active_task = asyncio.create_task(
                        send_assistant_turn("好的，接下来想聊什么新主题？", build_voice_engine(live_cfg))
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
                if len(audio_bytes) > 5 * 1024 * 1024:
                    await websocket.send_json({"type": "error", "message": "单次录音过长，请分段发言"})
                    await websocket.send_json({"type": "state", "state": "idle"})
                    continue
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
