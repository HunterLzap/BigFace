from __future__ import annotations

import base64
from pathlib import Path

import httpx

from ..levels import LEVELS
from .base import TTSProvider


def _load_local_voice_file(voice_value: str) -> tuple[str, str] | None:
    """If voice_value starts with 'local:', load the uploaded reference audio as (base64_data, mime)."""
    if not voice_value.startswith("local:"):
        return None
    path = Path(voice_value.removeprefix("local:"))
    if not path.is_file():
        return None
    ext = path.suffix.lower().lstrip(".")
    mime = "audio/wav" if ext == "wav" else "audio/mpeg" if ext == "mp3" else "audio/mp4"
    b64 = base64.b64encode(path.read_bytes()).decode("ascii")
    return b64, mime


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
        chosen_voice = (voice_override or "").strip() or self.default_voice
        payload: dict = {
            "model": self.model,
            "input": text,
            "voice": chosen_voice,
            "speed": lvl.tts_speed,
            "response_format": "mp3",
        }
        local_ref = _load_local_voice_file(chosen_voice)
        if local_ref:
            b64_audio, mime = local_ref
            # Compatible with CosyVoice2 / FishSpeech / SiliconFlow reference voice cloning payloads
            payload["voice"] = ""
            payload["references"] = [{"audio": f"data:{mime};base64,{b64_audio}", "text": ""}]

        async with httpx.AsyncClient(timeout=self.timeout) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code >= 400:
                raise RuntimeError(f"TTS 请求失败 ({resp.status_code}): {resp.text[:200]}")
            return resp.content
