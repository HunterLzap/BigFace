from __future__ import annotations

import json
from typing import Any

from ..db import ensure_user_progress, get_db, load_runtime_config
from ..levels import LANGUAGES, LEVELS, MIN_USER_TURNS_FOR_SLOT, SLOTS_PER_LEVEL
from ..providers import build_review_llm_provider
from ..providers.base import LLMProvider


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if len(lines) >= 3:
            text = "\n".join(lines[1:-1]).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]
    return json.loads(text)


def _build_review_messages(
    language: str,
    level: int,
    mode: str,
    turns: list[dict[str, Any]],
) -> list[dict[str, str]]:
    lang = LANGUAGES.get(language, LANGUAGES["en"])
    lvl = LEVELS.get(level, LEVELS[1])
    next_lvl = LEVELS.get(min(level + 1, 6), lvl)

    dialogue_lines = []
    for t in turns:
        speaker = "Learner" if t["role"] == "user" else "Partner"
        dialogue_lines.append(f"[#{t['turn_index']}] {speaker}: {t['transcript']}")
    transcript_block = "\n".join(dialogue_lines)

    exam_block = ""
    if mode == "exam":
        exam_block = (
            f"\nThis session is a Level L{lvl.level} ({lvl.cefr}) PROMOTION EXAM.\n"
            f"Criteria: {lvl.exam_directive}\n"
            "You MUST also include an 'exam' object in JSON:\n"
            '  "exam": {\n'
            '    "passed": true or false,\n'
            '    "overall_score": 0-100,\n'
            '    "dimensions": {"comprehension": 0-100, "fluency": 0-100, "accuracy": 0-100, "expression": 0-100},\n'
            '    "verdict_zh": "一句简明中文评语"\n'
            "  }\n"
            "Pass threshold: overall_score >= 75 and at least 3 meaningful learner turns."
        )

    system = (
        f"You are an expert, practical {lang.native_name} speaking & pronunciation coach reviewing a learner's voice session.\n"
        f"Current level: L{lvl.level} ({lvl.cefr}). Target upgrade phrasing: L{lvl.level}-{next_lvl.cefr} (natural, practical, immediately usable).\n"
        "Output ONLY valid JSON with this exact schema:\n"
        "{\n"
        '  "topic_title_zh": "本次实际沟通的简短中文主题名（4到10字，如：会议受挫倾诉、咖啡店点单）",\n'
        '  "summary_zh": "一句凝练总评（结合本次实际话题，不写空话）",\n'
        '  "details": [\n'
        '    {"label": "用词与句式", "content": "结合本次具体原句，指出最值得改的用词/语法/中式表达，并给出可直接复用的地道句型"},\n'
        '    {"label": "发音与读法", "content": "结合本次对话中出现的关键单词和短语，给出具体的音标/重音位置、连读弱读、尾音或语调读法指导"},\n'
        '    {"label": "下次练习", "content": "给出一个具体可立刻执行的口语微练习建议"}\n'
        "  ],\n"
        '  "highlights": [\n'
        "    {\n"
        '      "turn_index": 1,\n'
        '      "original": "learner original sentence",\n'
        '      "better": "more natural target-language phrasing",\n'
        '      "reason_zh": "具体说明原句哪里不地道、为什么这样改（20-60字，禁止泛泛而谈）",\n'
        '      "pronunciation_tip": "针对 better 句中的关键词/难词给出具体读法：音标/重音/连读/停顿节奏提示（中文说明）"\n'
        "    }\n"
        "  ]\n"
        "}\n"
        "Rules:\n"
        "- IGNORE opening Chinese setup turns where the learner is just choosing or confirming the conversation topic with the assistant (e.g. '我想聊点咖啡', '是的'). Do NOT include those setup turns in highlights.\n"
        "- For the actual target-language practice turns, include EVERY learner turn that has a grammar error, unnatural phrasing, or mixed-in Chinese when stuck (up to 8 turns), always using the exact turn_index.\n"
        "- NEVER give generic advice like '多加练习' or '统一用自然英文'. Always reference exact words/phrases from this session.\n"
        "- Skip turns that are already completely natural.\n"
        "- Never invent turns that did not happen."
        f"{exam_block}"
    )

    return [
        {"role": "system", "content": system},
        {"role": "user", "content": f"Conversation transcript:\n{transcript_block}"},
    ]


async def generate_or_get_review(
    session_id: str,
    db_path: str | None = None,
    llm_override: LLMProvider | None = None,
) -> dict[str, Any]:
    """
    Cache-first session review & exam evaluation.
    Calls LLM at most ONCE per session; subsequent reads cost 0 tokens.
    """
    conn = await get_db(db_path)
    try:
        cur = await conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
        session = await cur.fetchone()
        if not session:
            raise KeyError("会话不存在")

        # 1. Cache hit -> 0 token cost
        if session["review_json"]:
            cached = json.loads(session["review_json"])
            return cached

        tcur = await conn.execute(
            "SELECT * FROM turns WHERE session_id = ? ORDER BY turn_index ASC",
            (session_id,),
        )
        turn_rows = [dict(r) for r in await tcur.fetchall()]
        user_turns = [t for t in turn_rows if t["role"] == "user"]

        # Edge case: user hung up before saying anything
        if not user_turns:
            empty_review: dict[str, Any] = {
                "summary_zh": "本次尚未开口发言，准备好随时再来一轮。",
                "highlights": [],
            }
            if session["mode"] == "exam":
                empty_review["exam"] = {
                    "passed": False,
                    "overall_score": 0,
                    "dimensions": {"comprehension": 0, "fluency": 0, "accuracy": 0, "expression": 0},
                    "verdict_zh": "尚未完成考核对话。",
                }
            await conn.execute(
                """
                UPDATE sessions
                SET status = 'completed',
                    ended_at = COALESCE(ended_at, datetime('now')),
                    review_json = ?,
                    exam_passed = ?
                WHERE id = ?
                """,
                (
                    json.dumps(empty_review, ensure_ascii=False),
                    0 if session["mode"] == "exam" else None,
                    session_id,
                ),
            )
            await conn.commit()
            return empty_review

        # 2. Single LLM call for review / exam
        if llm_override is not None:
            llm = llm_override
        else:
            cfg = await load_runtime_config(db_path)
            llm = build_review_llm_provider(cfg)

        messages = _build_review_messages(
            language=session["language"],
            level=session["level"],
            mode=session["mode"],
            turns=turn_rows,
        )
        raw_content, usage = await llm.complete(messages, temperature=0.25, max_tokens=1800, json_mode=True)
        try:
            review_data = _extract_json_object(raw_content)
        except Exception:
            review_data = {
                "summary_zh": "已完成本轮练习，继续保持开口节奏。",
                "highlights": [],
            }

        highlights = (review_data.get("highlights") or [])[:8]
        review_data["highlights"] = highlights

        inferred_topic = (review_data.get("topic_title_zh") or "").strip()[:24]
        new_scenario_title = session["scenario_title"]
        if inferred_topic and session["mode"] != "exam" and new_scenario_title in ("新对话", "自由聊", ""):
            new_scenario_title = inferred_topic

        exam_passed: int | None = None
        if session["mode"] == "exam":
            exam_obj = review_data.get("exam") or {}
            passed_bool = bool(exam_obj.get("passed")) and len(user_turns) >= 3
            exam_obj["passed"] = passed_bool
            review_data["exam"] = exam_obj
            exam_passed = 1 if passed_bool else 0

        # Persist review + per-turn correction + token usage
        await conn.execute(
            """
            UPDATE sessions
            SET status = 'completed',
                scenario_title = ?,
                ended_at = COALESCE(ended_at, datetime('now')),
                review_json = ?,
                exam_passed = ?,
                prompt_tokens = prompt_tokens + ?,
                cached_tokens = cached_tokens + ?,
                completion_tokens = completion_tokens + ?
            WHERE id = ?
            """,
            (
                new_scenario_title,
                json.dumps(review_data, ensure_ascii=False),
                exam_passed,
                usage.prompt_tokens,
                usage.cached_tokens,
                usage.completion_tokens,
                session_id,
            ),
        )

        for item in highlights:
            t_idx = item.get("turn_index")
            if t_idx is not None:
                await conn.execute(
                    """
                    UPDATE turns
                    SET correction_json = ?
                    WHERE session_id = ? AND turn_index = ? AND role = 'user'
                    """,
                    (json.dumps(item, ensure_ascii=False), session_id, int(t_idx)),
                )

        # Update L1-L6 progression for this session's owner
        await _update_language_progress(
            conn=conn,
            user_id=session["user_id"] or "default",
            language=session["language"],
            session_level=session["level"],
            mode=session["mode"],
            user_turn_count=len(user_turns),
            exam_passed=bool(exam_passed),
        )

        await conn.commit()
        return review_data
    finally:
        await conn.close()


async def _update_language_progress(
    conn,
    user_id: str,
    language: str,
    session_level: int,
    mode: str,
    user_turn_count: int,
    exam_passed: bool,
) -> None:
    await ensure_user_progress(conn, user_id)
    cur = await conn.execute(
        "SELECT current_level, completed_slots FROM user_progress WHERE user_id = ? AND language = ?",
        (user_id, language),
    )
    row = await cur.fetchone()
    if not row:
        current_level, completed_slots = 1, 0
    else:
        current_level, completed_slots = int(row["current_level"]), int(row["completed_slots"])

    if mode == "exam" and exam_passed:
        new_level = min(6, max(current_level, session_level + 1))
        new_slots = 0 if new_level > current_level else completed_slots
        await conn.execute(
            """
            UPDATE user_progress
            SET current_level = ?, completed_slots = ?, updated_at = datetime('now')
            WHERE user_id = ? AND language = ?
            """,
            (new_level, new_slots, user_id, language),
        )
    elif mode == "practice" and session_level == current_level and user_turn_count >= MIN_USER_TURNS_FOR_SLOT:
        new_slots = min(SLOTS_PER_LEVEL, completed_slots + 1)
        await conn.execute(
            """
            UPDATE user_progress
            SET completed_slots = ?, updated_at = datetime('now')
            WHERE user_id = ? AND language = ?
            """,
            (new_slots, user_id, language),
        )
