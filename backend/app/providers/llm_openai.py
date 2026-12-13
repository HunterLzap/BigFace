from __future__ import annotations

import json
import re
from typing import AsyncIterator

from ..http_client import get_http_client
from .base import LLMChunk, LLMProvider, TokenUsage

_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", re.DOTALL)


def parse_usage(raw_usage: dict | None) -> TokenUsage:
    if not raw_usage:
        return TokenUsage()
    prompt_tokens = int(raw_usage.get("prompt_tokens") or 0)
    completion_tokens = int(raw_usage.get("completion_tokens") or 0)
    # Support OpenAI/Qwen (prompt_tokens_details.cached_tokens) and DeepSeek (prompt_cache_hit_tokens)
    details = raw_usage.get("prompt_tokens_details") or {}
    cached_tokens = int(
        details.get("cached_tokens")
        or raw_usage.get("prompt_cache_hit_tokens")
        or raw_usage.get("cached_tokens")
        or 0
    )
    return TokenUsage(
        prompt_tokens=prompt_tokens,
        cached_tokens=cached_tokens,
        completion_tokens=completion_tokens,
    )


class OpenAICompatibleLLM(LLMProvider):
    def __init__(self, base_url: str, api_key: str, model: str, timeout: float = 45.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.timeout = timeout

    async def stream_chat(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.7,
        max_tokens: int = 512,
    ) -> AsyncIterator[LLMChunk]:
        if not self.api_key:
            raise RuntimeError("请先在设置中填写对话模型（LLM）的 API Key")

        url = f"{self.base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": True,
            "stream_options": {"include_usage": True},
        }

        client = get_http_client()
        in_think = False
        async with client.stream("POST", url, headers=headers, json=payload, timeout=self.timeout) as resp:
            if resp.status_code >= 400:
                text = await resp.aread()
                raise RuntimeError(f"LLM 请求失败 ({resp.status_code}): {text.decode('utf-8', 'ignore')[:200]}")

            async for line in resp.aiter_lines():
                if not line or not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    chunk_json = json.loads(data_str)
                except json.JSONDecodeError:
                    continue

                usage = parse_usage(chunk_json.get("usage")) if chunk_json.get("usage") else None
                delta_text = ""
                choices = chunk_json.get("choices") or []
                if choices:
                    delta = choices[0].get("delta") or {}
                    delta_text = delta.get("content") or ""

                # Strip inline <think>...</think> reasoning tags so TTS never speaks internal thoughts
                if delta_text:
                    if "<think>" in delta_text:
                        in_think = True
                        delta_text = delta_text.split("<think>", 1)[0]
                    if in_think:
                        if "</think>" in delta_text:
                            in_think = False
                            delta_text = delta_text.split("</think>", 1)[1]
                        else:
                            delta_text = ""

                if delta_text or usage:
                    yield LLMChunk(delta=delta_text, usage=usage)

    async def complete(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.3,
        max_tokens: int = 1200,
        json_mode: bool = False,
    ) -> tuple[str, TokenUsage]:
        if not self.api_key:
            raise RuntimeError("请先在设置中填写模型（LLM）的 API Key")

        url = f"{self.base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        payload: dict = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        client = get_http_client()
        resp = await client.post(url, headers=headers, json=payload, timeout=self.timeout)
        if resp.status_code >= 400:
            raise RuntimeError(f"LLM 请求失败 ({resp.status_code}): {resp.text[:200]}")
        body = resp.json()
        content = ((body.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        content = _THINK_BLOCK_RE.sub("", content).strip()
        usage = parse_usage(body.get("usage"))
        return content, usage
