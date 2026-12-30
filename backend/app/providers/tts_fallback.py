from __future__ import annotations

import time

from ..db import record_api_log
from .base import TTSProvider


class ResilientTTS(TTSProvider):
    def __init__(self, primary: TTSProvider, fallback: TTSProvider, primary_name: str):
        self.primary = primary
        self.fallback = fallback
        self.primary_name = primary_name

    async def synthesize(self, text: str, language: str, level: int, voice_override: str | None = None) -> bytes:
        start = time.perf_counter()

        async def log(status: str, detail: str = "") -> None:
            await record_api_log(kind="tts", model=self.primary_name, status=status, detail=detail,
                                 latency_ms=int((time.perf_counter() - start) * 1000))

        try:
            audio = await self.primary.synthesize(text, language, level, voice_override)
        except Exception as exc:
            reason = f"{type(exc).__name__}: {exc}"
        else:
            if audio:
                await log("ok")
                return audio
            reason = "empty audio"

        try:
            audio = await self.fallback.synthesize(text, language, level, None)
            if not audio:
                raise RuntimeError("Edge TTS 未返回音频")
        except Exception as exc:
            await log("error", f"Edge: {type(exc).__name__}: {exc}; primary: {reason}")
            raise
        await log("fallback", reason)
        return audio
