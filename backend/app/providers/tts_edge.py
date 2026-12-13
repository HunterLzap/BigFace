from __future__ import annotations

import edge_tts

from ..levels import LANGUAGES, LEVELS
from .base import TTSProvider


class EdgeTTSProvider(TTSProvider):
    """Free, zero-key neural TTS with multilingual voices and L1-L6 speed control."""

    async def synthesize(
        self,
        text: str,
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> bytes:
        lang = LANGUAGES.get(language, LANGUAGES["en"])
        lvl = LEVELS.get(level, LEVELS[1])
        override = (voice_override or "").strip()
        # Only apply Edge voice override if it is Multilingual or matches the target language prefix
        if override and ("Multilingual" in override or override.lower().startswith(f"{lang.code}-")):
            voice = override
        else:
            voice = lang.default_edge_voice

        communicate = edge_tts.Communicate(text=text, voice=voice, rate=lvl.tts_rate)
        chunks: list[bytes] = []
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                chunks.append(chunk["data"])
        return b"".join(chunks)
