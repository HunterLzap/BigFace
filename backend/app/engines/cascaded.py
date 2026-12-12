from __future__ import annotations

import asyncio
import re
from collections import deque
from typing import AsyncIterator

from ..providers.base import ASRProvider, LLMProvider, TTSProvider, TokenUsage
from .base import EngineEvent, VoiceEngine

# Sentence boundaries for Latin & CJK punctuation
_SENTENCE_SPLIT_RE = re.compile(r"([.!?。？！\n]+)")
_MIN_SENTENCE_CHARS = 12
MAX_SLIDING_WINDOW_TURNS = 16  # 16 user+assistant pairs = 32 messages

# Small in-memory cache for preset opening lines (0ms, 0 cost on repeat calls)
_OPENING_AUDIO_CACHE: dict[tuple[str, str, int, str], bytes] = {}
_OPENING_CACHE_MAX = 64


def _effective_length(text: str) -> int:
    # CJK characters carry higher semantic density than Latin letters
    total = 0
    for ch in text:
        total += 2 if ord(ch) > 0x2E80 else 1
    return total


def pop_complete_sentences(buffer: str, min_chars: int = _MIN_SENTENCE_CHARS) -> tuple[list[str], str]:
    """Extract ready-to-speak sentences from a streaming LLM buffer."""
    parts = _SENTENCE_SPLIT_RE.split(buffer)
    if len(parts) <= 1:
        return [], buffer

    sentences: list[str] = []
    acc = ""
    i = 0
    while i + 1 < len(parts):
        segment = parts[i] + parts[i + 1]
        acc += segment
        if _effective_length(acc.strip()) >= min_chars:
            sentences.append(acc.strip())
            acc = ""
        i += 2

    remainder = acc + (parts[-1] if len(parts) % 2 == 1 else "")
    return sentences, remainder


def build_windowed_messages(
    system_prompt: str,
    history: list[dict[str, str]],
    user_text: str,
    max_turns: int = MAX_SLIDING_WINDOW_TURNS,
) -> list[dict[str, str]]:
    """
    Preserve an immutable static system prompt prefix for optimal Prompt Cache hits,
    and apply a clean sliding window when long sessions exceed max_turns pairs.
    """
    max_msgs = max_turns * 2
    trimmed = history[-max_msgs:] if len(history) > max_msgs else history
    messages = [{"role": "system", "content": system_prompt}]
    messages.extend(trimmed)
    messages.append({"role": "user", "content": user_text})
    return messages


class CascadedEngine(VoiceEngine):
    """Low-latency sentence-level streaming pipeline: ASR -> LLM(Stream) -> Ordered Concurrent TTS."""

    def __init__(self, asr: ASRProvider, llm: LLMProvider, tts: TTSProvider) -> None:
        self.asr = asr
        self.llm = llm
        self.tts = tts

    async def synthesize_opening(
        self,
        opening_text: str,
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> bytes:
        key = (opening_text, language, level, voice_override or "")
        cached = _OPENING_AUDIO_CACHE.get(key)
        if cached:
            return cached
        audio = await self.tts.synthesize(opening_text, language, level, voice_override)
        if audio:
            if len(_OPENING_AUDIO_CACHE) >= _OPENING_CACHE_MAX:
                _OPENING_AUDIO_CACHE.pop(next(iter(_OPENING_AUDIO_CACHE)))
            _OPENING_AUDIO_CACHE[key] = audio
        return audio

    async def process_user_audio(
        self,
        audio_bytes: bytes,
        mime_type: str,
        system_prompt: str,
        history: list[dict[str, str]],
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> AsyncIterator[EngineEvent]:
        yield EngineEvent(kind="state", state="thinking")
        transcript = await self.asr.transcribe(audio_bytes, mime_type, language=language)
        if not transcript:
            yield EngineEvent(kind="error", text="没有听清，请再说一次")
            yield EngineEvent(kind="state", state="idle")
            return

        yield EngineEvent(kind="user_transcript", text=transcript)
        async for ev in self._stream_llm_and_tts(
            user_text=transcript,
            system_prompt=system_prompt,
            history=history,
            language=language,
            level=level,
            voice_override=voice_override,
        ):
            yield ev

    async def process_user_text(
        self,
        user_text: str,
        system_prompt: str,
        history: list[dict[str, str]],
        language: str,
        level: int,
        voice_override: str | None = None,
    ) -> AsyncIterator[EngineEvent]:
        cleaned = user_text.strip()
        if not cleaned:
            yield EngineEvent(kind="state", state="idle")
            return
        yield EngineEvent(kind="state", state="thinking")
        yield EngineEvent(kind="user_transcript", text=cleaned)
        async for ev in self._stream_llm_and_tts(
            user_text=cleaned,
            system_prompt=system_prompt,
            history=history,
            language=language,
            level=level,
            voice_override=voice_override,
        ):
            yield ev

    async def _stream_llm_and_tts(
        self,
        user_text: str,
        system_prompt: str,
        history: list[dict[str, str]],
        language: str,
        level: int,
        voice_override: str | None,
    ) -> AsyncIterator[EngineEvent]:
        messages = build_windowed_messages(system_prompt, history, user_text)
        sentence_buffer = ""
        full_reply = ""
        usage = TokenUsage()
        tts_queue: deque[asyncio.Task[bytes]] = deque()
        speaking_emitted = False

        try:
            async for chunk in self.llm.stream_chat(messages):
                if chunk.usage:
                    usage = chunk.usage
                if not chunk.delta:
                    continue

                full_reply += chunk.delta
                sentence_buffer += chunk.delta
                yield EngineEvent(kind="transcript_delta", text=chunk.delta)

                ready_sentences, sentence_buffer = pop_complete_sentences(sentence_buffer)
                for sentence in ready_sentences:
                    tts_queue.append(
                        asyncio.create_task(
                            self.tts.synthesize(sentence, language, level, voice_override)
                        )
                    )

                # Drain already-completed TTS tasks in strict FIFO order without blocking LLM stream
                while tts_queue and tts_queue[0].done():
                    audio_bytes = await tts_queue.popleft()
                    if audio_bytes:
                        if not speaking_emitted:
                            speaking_emitted = True
                            yield EngineEvent(kind="state", state="speaking")
                        yield EngineEvent(kind="audio_chunk", audio=audio_bytes)

            # Flush remaining partial sentence
            tail = sentence_buffer.strip()
            if tail:
                tts_queue.append(
                    asyncio.create_task(
                        self.tts.synthesize(tail, language, level, voice_override)
                    )
                )

            while tts_queue:
                audio_bytes = await tts_queue.popleft()
                if audio_bytes:
                    if not speaking_emitted:
                        speaking_emitted = True
                        yield EngineEvent(kind="state", state="speaking")
                    yield EngineEvent(kind="audio_chunk", audio=audio_bytes)

            yield EngineEvent(kind="turn_done", text=full_reply.strip(), usage=usage)
            yield EngineEvent(kind="state", state="idle")
        finally:
            for pending in tts_queue:
                if not pending.done():
                    pending.cancel()
