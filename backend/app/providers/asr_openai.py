from __future__ import annotations

import asyncio
import shutil

import httpx

from .base import ASRProvider


async def _convert_to_wav_16k(audio_bytes: bytes) -> bytes:
    """Normalize browser webm/mp4/aac audio into 16kHz mono WAV via ffmpeg stdin/stdout pipe."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return audio_bytes

    proc = await asyncio.create_subprocess_exec(
        ffmpeg,
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "wav",
        "pipe:1",
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, _ = await proc.communicate(audio_bytes)
    if proc.returncode == 0 and stdout:
        return stdout
    return audio_bytes


class OpenAICompatibleASR(ASRProvider):
    def __init__(self, base_url: str, api_key: str, model: str, timeout: float = 30.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.timeout = timeout

    async def transcribe(self, audio_bytes: bytes, mime_type: str, language: str | None = None) -> str:
        if not self.api_key:
            raise RuntimeError("请先在设置中填写语音识别（ASR）的 API Key")

        ext = "wav"
        payload = audio_bytes
        if "wav" not in mime_type.lower():
            converted = await _convert_to_wav_16k(audio_bytes)
            if converted is not audio_bytes:
                payload = converted
                mime_type = "audio/wav"
                ext = "wav"
            elif "mp4" in mime_type.lower() or "m4a" in mime_type.lower():
                ext = "m4a"
            elif "webm" in mime_type.lower():
                ext = "webm"
            elif "ogg" in mime_type.lower():
                ext = "ogg"

        url = f"{self.base_url}/audio/transcriptions"
        headers = {"Authorization": f"Bearer {self.api_key}"}
        # Note: omit strict language param so multilingual / Chinese-English code-switching works seamlessly
        data = {"model": self.model}
        files = {"file": (f"speech.{ext}", payload, mime_type or "audio/wav")}

        async with httpx.AsyncClient(timeout=self.timeout) as client:
            resp = await client.post(url, headers=headers, data=data, files=files)
            if resp.status_code >= 400:
                raise RuntimeError(f"ASR 请求失败 ({resp.status_code}): {resp.text[:200]}")
            body = resp.json()
            return (body.get("text") or "").strip()
