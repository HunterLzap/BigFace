from __future__ import annotations

import httpx

from ..levels import LEVELS
from .base import TTSProvider


class OpenAICompatibleTTS(TTSProvider):
    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str = "tts-1",
        default_voice: str = "alloy",
        timeout: float = 30.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.default_voice = default_voice or "alloy"
        self.timeout = timeout

    async def synthesize(
        self,
        text: str,
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> bytes:
        if not self.api_key:
            raise RuntimeError("请先在设置中填写语音合成（TTS）的 API Key，或切换为免费 Edge-TTS")

        lvl = LEVELS.get(level, LEVELS[1])
        url = f"{self.base_url}/audio/speech"
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.model,
            "input": text,
            "voice": (voice_override or "").strip() or self.default_voice,
            "speed": lvl.tts_speed,
            "response_format": "mp3",
        }

        async with httpx.AsyncClient(timeout=self.timeout) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code >= 400:
                raise RuntimeError(f"TTS 请求失败 ({resp.status_code}): {resp.text[:200]}")
            return resp.content
