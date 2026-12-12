from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import AsyncIterator

from ..providers.base import TokenUsage


@dataclass
class EngineEvent:
    """Unified event contract between any VoiceEngine (Cascaded or Realtime) and WebSocket layer."""

    kind: str  # "state" | "user_transcript" | "transcript_delta" | "audio_chunk" | "turn_done" | "error"
    state: str = ""  # "thinking" | "speaking" | "idle"
    text: str = ""
    audio: bytes = b""
    usage: TokenUsage = field(default_factory=TokenUsage)


class VoiceEngine(ABC):
    @abstractmethod
    async def synthesize_opening(
        self,
        opening_text: str,
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> bytes:
        raise NotImplementedError

    @abstractmethod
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
        raise NotImplementedError

    @abstractmethod
    async def process_user_text(
        self,
        user_text: str,
        system_prompt: str,
        history: list[dict[str, str]],
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> AsyncIterator[EngineEvent]:
        raise NotImplementedError
