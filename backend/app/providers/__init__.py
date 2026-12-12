from __future__ import annotations

from ..config import RuntimeConfig
from .asr_openai import OpenAICompatibleASR
from .base import ASRProvider, LLMProvider, TTSProvider
from .llm_openai import OpenAICompatibleLLM
from .tts_edge import EdgeTTSProvider
from .tts_mimo import MiMoTTSProvider
from .tts_openai import OpenAICompatibleTTS


def build_asr_provider(cfg: RuntimeConfig) -> ASRProvider:
    return OpenAICompatibleASR(
        base_url=cfg.asr_base_url,
        api_key=cfg.asr_api_key,
        model=cfg.asr_model,
    )


def build_chat_llm_provider(cfg: RuntimeConfig) -> LLMProvider:
    return OpenAICompatibleLLM(
        base_url=cfg.llm_base_url,
        api_key=cfg.llm_api_key,
        model=cfg.llm_model,
    )


def build_review_llm_provider(cfg: RuntimeConfig) -> LLMProvider:
    base_url, api_key, model = cfg.effective_review_llm()
    return OpenAICompatibleLLM(
        base_url=base_url,
        api_key=api_key,
        model=model,
    )


def build_tts_provider(cfg: RuntimeConfig) -> TTSProvider:
    provider = cfg.tts_provider.lower()
    if provider == "mimo":
        return MiMoTTSProvider(
            base_url=cfg.tts_base_url,
            api_key=cfg.tts_api_key,
            model=cfg.tts_model,
            default_voice=cfg.tts_voice or "mimo_default",
        )
    if provider == "openai":
        return OpenAICompatibleTTS(
            base_url=cfg.tts_base_url,
            api_key=cfg.tts_api_key,
            model=cfg.tts_model,
            default_voice=cfg.tts_voice or "alloy",
        )
    return EdgeTTSProvider()
