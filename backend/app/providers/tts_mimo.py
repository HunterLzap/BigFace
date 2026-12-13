from __future__ import annotations

import base64
from pathlib import Path

import httpx

from .base import TTSProvider


class MiMoTTSProvider(TTSProvider):
    """
    Adapter for Xiaomi MiMo-TTS (both official api.xiaomimimo.com and TokenDance gateway).
    MiMo-TTS uses /chat/completions with an `audio` object and returns base64 audio in
    choices[0].message.audio.data.
    """

    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str = "mimo-v2.5-tts",
        default_voice: str = "mimo_default",
        timeout: float = 30.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model or "mimo-v2.5-tts"
        self.default_voice = default_voice or "mimo_default"
        self.timeout = timeout

    async def synthesize(
        self,
        text: str,
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> bytes:
        if not self.base_url or not self.api_key or not self.model:
            raise RuntimeError("请先在云端控制台填写该语音接口的 Base URL、Model 与 API Key")

        url = f"{self.base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        pace_hint = "Speak slightly slower and very clearly." if level <= 2 else "Speak naturally and warmly."
        chosen_voice = (voice_override or "").strip() or self.default_voice
        user_content: str | list[dict] = pace_hint
        audio_cfg: dict = {"format": "mp3"}

        if chosen_voice.startswith("local:"):
            path = Path(chosen_voice.removeprefix("local:"))
            if path.is_file():
                ext = path.suffix.lower().lstrip(".") or "wav"
                b64_ref = base64.b64encode(path.read_bytes()).decode("ascii")
                user_content = [
                    {"type": "text", "text": pace_hint},
                    {"type": "input_audio", "input_audio": {"data": b64_ref, "format": ext}},
                ]
            else:
                audio_cfg["voice"] = "mimo_default"
        else:
            audio_cfg["voice"] = chosen_voice

        payload = {
            "model": self.model,
            "messages": [
                {"role": "user", "content": user_content},
                {"role": "assistant", "content": text},
            ],
            "audio": audio_cfg,
        }

        async with httpx.AsyncClient(timeout=self.timeout) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code >= 400:
                raise RuntimeError(f"MiMo-TTS 请求失败 ({resp.status_code}): {resp.text[:200]}")
            body = resp.json()
            audio_obj = (((body.get("choices") or [{}])[0].get("message") or {}).get("audio")) or {}
            b64_data = audio_obj.get("data") or ""
            if not b64_data:
                raise RuntimeError("MiMo-TTS 未返回音频数据，请检查模型名与音色配置")
            return base64.b64decode(b64_data)
