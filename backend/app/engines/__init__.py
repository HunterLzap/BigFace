from __future__ import annotations

from ..config import RuntimeConfig
from ..providers import build_asr_provider, build_chat_llm_provider, build_tts_provider
from .base import VoiceEngine
from .cascaded import CascadedEngine
from .realtime_stub import RealtimeEngineStub


def build_voice_engine(cfg: RuntimeConfig) -> VoiceEngine:
    if cfg.engine_type.lower() == "realtime":
        return RealtimeEngineStub()
    return CascadedEngine(
        asr=build_asr_provider(cfg),
        llm=build_chat_llm_provider(cfg),
        tts=build_tts_provider(cfg),
    )
