from __future__ import annotations

from ..config import RuntimeConfig
from .asr_openai import OpenAICompatibleASR
from .base import ASRProvider, LLMProvider, TTSProvider
from .llm_openai import OpenAICompatibleLLM, ResilientLLM
from .tts_edge import EdgeTTSProvider
from .tts_fallback import ResilientTTS
from .tts_mimo import MiMoTTSProvider
from .tts_openai import OpenAICompatibleTTS


def build_asr_provider(cfg: RuntimeConfig) -> ASRProvider:
    return OpenAICompatibleASR(
        base_url=cfg.asr_base_url,
        api_key=cfg.asr_api_key,
        model=cfg.asr_model,
    )


def build_chat_llm_provider(cfg: RuntimeConfig) -> LLMProvider:
    fallback = None
    if cfg.fallback_llm_base_url and cfg.fallback_llm_api_key and cfg.fallback_llm_model:
        fallback = OpenAICompatibleLLM(cfg.fallback_llm_base_url, cfg.fallback_llm_api_key, cfg.fallback_llm_model)
    primary = OpenAICompatibleLLM(
        base_url=cfg.llm_base_url,
        api_key=cfg.llm_api_key,
        model=cfg.llm_model,
    )
    return ResilientLLM(primary, fallback, cfg.llm_max_concurrency)


def build_review_llm_provider(cfg: RuntimeConfig) -> LLMProvider:
    if not (cfg.review_llm_base_url or cfg.review_llm_api_key or cfg.review_llm_model):
        return build_chat_llm_provider(cfg)
    base_url, api_key, model = cfg.effective_review_llm()
    return OpenAICompatibleLLM(
        base_url=base_url,
        api_key=api_key,
        model=model,
    )


def build_tts_provider(cfg: RuntimeConfig) -> TTSProvider:
    provider = cfg.tts_provider.lower()
    if provider == "mimo":
        primary = MiMoTTSProvider(
            base_url=cfg.tts_base_url,
            api_key=cfg.tts_api_key,
            model=cfg.tts_model,
            default_voice=cfg.tts_voice or "mimo_default",
        )
    elif provider == "openai":
        primary = OpenAICompatibleTTS(
            base_url=cfg.tts_base_url,
            api_key=cfg.tts_api_key,
            model=cfg.tts_model,
            default_voice=cfg.tts_voice or "alloy",
        )
    else:
        return EdgeTTSProvider()
    # ResilientTTS records the final outcome, including Edge retries.
    return ResilientTTS(primary, EdgeTTSProvider(log_requests=False), primary_name=provider)
