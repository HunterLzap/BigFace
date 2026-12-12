from __future__ import annotations

from typing import AsyncIterator

from .base import EngineEvent, VoiceEngine


class RealtimeEngineStub(VoiceEngine):
    """
    Placeholder adapter for end-to-end realtime voice models
    (Qwen-Omni-Realtime / Gemini Live / OpenAI Realtime / Doubao Realtime).
    Implements the exact same VoiceEngine event contract so frontend and routers stay untouched.
    """

    async def synthesize_opening(
        self,
        opening_text: str,
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> bytes:
        raise NotImplementedError("端到端语音引擎将在阶段三接入，请先在设置中切回「级联引擎」")

    async def process_user_audio(
        self,
        audio_bytes: bytes,
        mime_type: str,
        system_prompt: str,
        history: list[dict[str, str]],
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> AsyncIterator[EngineEvent]:
        yield EngineEvent(kind="error", text="端到端语音引擎暂未启用，请在设置中切换为级联引擎")
        yield EngineEvent(kind="state", state="idle")

    async def process_user_text(
        self,
        user_text: str,
        system_prompt: str,
        history: list[dict[str, str]],
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> AsyncIterator[EngineEvent]:
        yield EngineEvent(kind="error", text="端到端语音引擎暂未启用，请在设置中切换为级联引擎")
        yield EngineEvent(kind="state", state="idle")
