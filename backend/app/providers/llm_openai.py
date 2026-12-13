from __future__ import annotations

import json
import re
import time
from typing import AsyncIterator

from ..db import record_api_log
from ..http_client import get_http_client
from .base import LLMChunk, LLMProvider, TokenUsage

_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", re.DOTALL)


def parse_usage(raw_usage: dict | None) -> TokenUsage:
    if not raw_usage:
        return TokenUsage()
    prompt_tokens = int(raw_usage.get("prompt_tokens") or 0)
    completion_tokens = int(raw_usage.get("completion_tokens") or 0)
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
        max_tokens: int = 1024,
    ) -> AsyncIterator[LLMChunk]:
        if not self.api_key:
            raise RuntimeError("请先在云端控制台填写 LLM 的 API Key")

        url = f"{self.base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        base_payload = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": True,
            "stream_options": {"include_usage": True},
        }
        # Disable thinking mode on reasoning models (Spark-X2.5 / Qwen3 / DeepSeek etc.)
        # Fall back cleanly without extra flag if gateway rejects it with 400.
        payloads = [
            {**base_payload, "enable_thinking": False},
            base_payload,
        ]

        client = get_http_client()
        t0 = time.perf_counter()
        final_usage = TokenUsage()
        finish_reason = ""
        emitted_chars = 0

        for idx, payload in enumerate(payloads):
            in_think = False
            async with client.stream("POST", url, headers=headers, json=payload, timeout=self.timeout) as resp:
                if resp.status_code == 400 and idx == 0:
                    await resp.aread()
                    continue
                if resp.status_code >= 400:
                    text = (await resp.aread()).decode("utf-8", "ignore")[:200]
                    await record_api_log(
                        kind="llm",
                        model=self.model,
                        status="error",
                        latency_ms=int((time.perf_counter() - t0) * 1000),
                        detail=f"HTTP {resp.status_code}: {text}",
                    )
                    raise RuntimeError(f"LLM 请求失败 ({resp.status_code}): {text}")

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
                    if usage:
                        final_usage = usage
                    delta_text = ""
                    choices = chunk_json.get("choices") or []
                    if choices:
                        fr = choices[0].get("finish_reason")
                        if fr:
                            finish_reason = str(fr)
                        delta = choices[0].get("delta") or {}
                        delta_text = delta.get("content") or ""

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

                    if delta_text:
                        emitted_chars += len(delta_text)
                    if delta_text or usage:
                        yield LLMChunk(delta=delta_text, usage=usage)

                await record_api_log(
                    kind="llm",
                    model=self.model,
                    status="ok" if emitted_chars > 0 else "error",
                    latency_ms=int((time.perf_counter() - t0) * 1000),
                    prompt_tokens=final_usage.prompt_tokens,
                    cached_tokens=final_usage.cached_tokens,
                    completion_tokens=final_usage.completion_tokens,
                    finish_reason=finish_reason,
                    detail="" if emitted_chars > 0 else "模型未输出正文（可能思考耗时过长）",
                )
                return

    async def complete(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.3,
        max_tokens: int = 2048,
        json_mode: bool = False,
    ) -> tuple[str, TokenUsage]:
        if not self.api_key:
            raise RuntimeError("请先在云端控制台填写 LLM 的 API Key")

        url = f"{self.base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        base_payload: dict = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }
        if json_mode:
            base_payload["response_format"] = {"type": "json_object"}

        payloads = [
            {**base_payload, "enable_thinking": False},
            base_payload,
        ]

        client = get_http_client()
        t0 = time.perf_counter()
        resp = None
        for idx, payload in enumerate(payloads):
            resp = await client.post(url, headers=headers, json=payload, timeout=self.timeout)
            if resp.status_code == 400 and idx == 0:
                continue
            break

        assert resp is not None
        latency_ms = int((time.perf_counter() - t0) * 1000)
        if resp.status_code >= 400:
            err_txt = resp.text[:200]
            await record_api_log(
                kind="llm",
                model=self.model,
                status="error",
                latency_ms=latency_ms,
                detail=f"HTTP {resp.status_code}: {err_txt}",
            )
            raise RuntimeError(f"LLM 请求失败 ({resp.status_code}): {err_txt}")

        body = resp.json()
        choice = (body.get("choices") or [{}])[0]
        finish_reason = str(choice.get("finish_reason") or "")
        content = (choice.get("message") or {}).get("content") or ""
        content = _THINK_BLOCK_RE.sub("", content).strip()
        usage = parse_usage(body.get("usage"))
        await record_api_log(
            kind="llm",
            model=self.model,
            status="ok" if content else "error",
            latency_ms=latency_ms,
            prompt_tokens=usage.prompt_tokens,
            cached_tokens=usage.cached_tokens,
            completion_tokens=usage.completion_tokens,
            finish_reason=finish_reason,
            detail="" if content else "模型未输出正文",
        )
        return content, usage
