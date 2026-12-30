from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BASE_DIR.parent

# Load .env from project root or backend dir if present
for env_path in (PROJECT_ROOT / ".env", BASE_DIR / ".env"):
    if env_path.exists():
        load_dotenv(env_path, override=False)


def _env(key: str, default: str = "") -> str:
    return os.getenv(key, default).strip()


INT_RANGES = {
    "llm_max_concurrency": (1, 100),
    "global_daily_token_limit": (0, 2**63 - 1),
    "default_daily_turn_limit": (0, 10000),
    "ad_reward_turns": (1, 200),
    "ad_daily_max_views": (0, 50),
}


CONFIG_KEYS = {
    *INT_RANGES,
    "wechat_app_id",
    "wechat_app_secret",
    "engine_type",
    "fallback_llm_base_url",
    "fallback_llm_api_key",
    "fallback_llm_model",
    "ad_unit_id",
    "llm_base_url",
    "llm_api_key",
    "llm_model",
    "review_llm_base_url",
    "review_llm_api_key",
    "review_llm_model",
    "asr_provider",
    "asr_base_url",
    "asr_api_key",
    "asr_model",
    "tts_provider",
    "tts_base_url",
    "tts_api_key",
    "tts_model",
    "tts_voice",
}


@dataclass
class RuntimeConfig:
    # Access protection (empty = open for local dev)
    access_code: str = ""
    wechat_app_id: str = ""
    wechat_app_secret: str = ""
    admin_password: str = ""

    # Engine type: "cascaded" | "realtime"
    engine_type: str = "cascaded"

    # Chat & Translate LLM (fast, cost-effective OpenAI-compatible)
    llm_base_url: str = "https://api.deepseek.com/v1"
    llm_api_key: str = ""
    llm_model: str = "deepseek-chat"

    # Optional separate Review & Exam LLM (falls back to Chat LLM when empty)
    review_llm_base_url: str = ""
    review_llm_api_key: str = ""
    review_llm_model: str = ""

    # ASR (OpenAI-compatible /v1/audio/transcriptions, e.g. SiliconFlow SenseVoiceSmall / Groq Whisper)
    asr_provider: str = "openai"
    asr_base_url: str = "https://api.siliconflow.cn/v1"
    asr_api_key: str = ""
    asr_model: str = "FunAudioLLM/SenseVoiceSmall"

    # TTS ("edge" for free built-in Edge-TTS, or "openai" for /v1/audio/speech)
    tts_provider: str = "edge"
    tts_base_url: str = "https://api.openai.com/v1"
    tts_api_key: str = ""
    tts_model: str = "tts-1"
    tts_voice: str = ""

    fallback_llm_base_url: str = ""
    fallback_llm_api_key: str = ""
    fallback_llm_model: str = ""
    llm_max_concurrency: int = 10
    global_daily_token_limit: int = 0
    default_daily_turn_limit: int = 30
    ad_unit_id: str = ""
    ad_reward_turns: int = 15
    ad_daily_max_views: int = 5

    # Storage
    db_path: str = str(PROJECT_ROOT / "data" / "bigface.db")

    @classmethod
    def from_env(cls) -> "RuntimeConfig":
        return cls(
            wechat_app_id=_env("WECHAT_APP_ID", ""),
            wechat_app_secret=_env("WECHAT_APP_SECRET", ""),
            access_code=_env("APP_ACCESS_CODE", ""),
            admin_password=_env("ADMIN_PASSWORD", ""),
            engine_type=_env("ENGINE_TYPE", "cascaded"),
            llm_base_url=_env("LLM_BASE_URL", "https://api.deepseek.com/v1"),
            llm_api_key=_env("LLM_API_KEY", ""),
            llm_model=_env("LLM_MODEL", "deepseek-chat"),
            review_llm_base_url=_env("REVIEW_LLM_BASE_URL", ""),
            review_llm_api_key=_env("REVIEW_LLM_API_KEY", ""),
            review_llm_model=_env("REVIEW_LLM_MODEL", ""),
            asr_provider=_env("ASR_PROVIDER", "openai"),
            asr_base_url=_env("ASR_BASE_URL", "https://api.siliconflow.cn/v1"),
            asr_api_key=_env("ASR_API_KEY", ""),
            asr_model=_env("ASR_MODEL", "FunAudioLLM/SenseVoiceSmall"),
            tts_provider=_env("TTS_PROVIDER", "edge"),
            tts_base_url=_env("TTS_BASE_URL", "https://api.openai.com/v1"),
            tts_api_key=_env("TTS_API_KEY", ""),
            tts_model=_env("TTS_MODEL", "tts-1"),
            tts_voice=_env("TTS_VOICE", ""),
            db_path=_env("DB_PATH", str(PROJECT_ROOT / "data" / "bigface.db")),
        ).with_overrides({
            name: _env(name.upper())
            for name in (*INT_RANGES, "fallback_llm_base_url", "fallback_llm_api_key", "fallback_llm_model", "ad_unit_id")
        })

    def with_overrides(self, overrides: dict[str, str]) -> "RuntimeConfig":
        data: dict[str, Any] = self.__dict__.copy()
        for k, v in overrides.items():
            if k in INT_RANGES:
                low, high = INT_RANGES[k]
                try:
                    data[k] = max(low, min(high, int(v)))
                except (TypeError, ValueError, OverflowError):
                    continue
            elif k in CONFIG_KEYS and v is not None:
                data[k] = v.strip()
        return RuntimeConfig(**data)

    def effective_review_llm(self) -> tuple[str, str, str]:
        base_url = self.review_llm_base_url or self.llm_base_url
        api_key = self.review_llm_api_key or self.llm_api_key
        model = self.review_llm_model or self.llm_model
        return base_url, api_key, model

    def masked_dict(self) -> dict[str, Any]:
        return self.public_dict()

    def public_dict(self) -> dict[str, Any]:
        def mask(key: str) -> str:
            if not key:
                return ""
            if len(key) <= 8:
                return "****"
            return f"{key[:4]}...{key[-4:]}"

        return {
            "wechat_app_id": self.wechat_app_id,
            "wechat_app_secret_masked": mask(self.wechat_app_secret),
            "wechat_has_secret": bool(self.wechat_app_secret),
            "engine_type": self.engine_type,
            "llm_base_url": self.llm_base_url,
            "llm_api_key_masked": mask(self.llm_api_key),
            "llm_has_key": bool(self.llm_api_key),
            "llm_model": self.llm_model,
            "fallback_llm_api_key_masked": mask(self.fallback_llm_api_key),
            "fallback_llm_has_key": bool(self.fallback_llm_api_key),
            "fallback_llm_base_url": self.fallback_llm_base_url,
            "fallback_llm_model": self.fallback_llm_model,
            "llm_max_concurrency": self.llm_max_concurrency,
            "global_daily_token_limit": self.global_daily_token_limit,
            "default_daily_turn_limit": self.default_daily_turn_limit,
            "ad_unit_id": self.ad_unit_id,
            "ad_reward_turns": self.ad_reward_turns,
            "ad_daily_max_views": self.ad_daily_max_views,
            "review_llm_base_url": self.review_llm_base_url,
            "review_llm_api_key_masked": mask(self.review_llm_api_key),
            "review_llm_has_key": bool(self.review_llm_api_key),
            "review_llm_model": self.review_llm_model,
            "asr_provider": self.asr_provider,
            "asr_base_url": self.asr_base_url,
            "asr_api_key_masked": mask(self.asr_api_key),
            "asr_has_key": bool(self.asr_api_key),
            "asr_model": self.asr_model,
            "tts_provider": self.tts_provider,
            "tts_base_url": self.tts_base_url,
            "tts_api_key_masked": mask(self.tts_api_key),
            "tts_has_key": bool(self.tts_api_key),
            "tts_model": self.tts_model,
            "tts_voice": self.tts_voice,
        }


BASE_CONFIG = RuntimeConfig.from_env()
