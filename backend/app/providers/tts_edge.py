from __future__ import annotations

import time

import edge_tts

from ..db import record_api_log
from ..levels import LANGUAGES, LEVELS
from .base import TTSProvider


class EdgeTTSProvider(TTSProvider):
    """Free, zero-key neural TTS with multilingual voices and L1-L6 speed control."""

    def __init__(self, *, log_requests: bool = True):
        self.log_requests = log_requests

    async def synthesize(
        self,
        text: str,
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> bytes:
        override = (voice_override or "").strip()
        if language == "zh":
            if override and ("Multilingual" in override or override.lower().startswith("zh-")):
                voice = override
            else:
                voice = "zh-CN-XiaoxiaoNeural"
            rate = "+0%"
        else:
            lang = LANGUAGES.get(language, LANGUAGES["en"])
            lvl = LEVELS.get(level, LEVELS[1])
            if override and ("Multilingual" in override or override.lower().startswith(f"{lang.code}-")):
                voice = override
            else:
                voice = lang.default_edge_voice
            rate = lvl.tts_rate

        t0 = time.perf_counter()
        communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)
        chunks: list[bytes] = []
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                chunks.append(chunk["data"])
        audio = b"".join(chunks)
        if self.log_requests:
            await record_api_log(
                kind="tts",
                model=f"edge/{voice}",
                status="ok" if audio else "error",
                latency_ms=int((time.perf_counter() - t0) * 1000),
                detail=text[:60],
            )
        return audio
