from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from ..auth import require_access
from ..db import get_db
from ..levels import LANGUAGES, LEVELS, SLOTS_PER_LEVEL
from ..services.stats import get_summary_stats

router = APIRouter(prefix="/api", tags=["home"], dependencies=[Depends(require_access)])


class CreateScenarioPayload(BaseModel):
    title: str
    language: str = "en"
    level: int = 1
    system_prompt: str = ""


@router.get("/home")
async def get_home(language: str = "en") -> dict:
    lang_code = language if language in LANGUAGES else "en"
    conn = await get_db()
    try:
        pcur = await conn.execute("SELECT language, current_level, completed_slots FROM language_progress")
        progress_map = {
            r["language"]: {
                "current_level": int(r["current_level"]),
                "completed_slots": int(r["completed_slots"]),
                "slots_per_level": SLOTS_PER_LEVEL,
                "exam_ready": int(r["completed_slots"]) >= SLOTS_PER_LEVEL,
            }
            for r in await pcur.fetchall()
        }

        scur = await conn.execute(
            """
            SELECT id, title, language, level, system_prompt, opening_line, is_preset
            FROM scenarios
            WHERE language = ?
            ORDER BY is_preset DESC, level ASC, created_at DESC
            """,
            (lang_code,),
        )
        scenarios = [dict(r) for r in await scur.fetchall()]
    finally:
        await conn.close()

    stats = await get_summary_stats()
    lang_list = []
    for code, spec in LANGUAGES.items():
        prog = progress_map.get(
            code,
            {"current_level": 1, "completed_slots": 0, "slots_per_level": SLOTS_PER_LEVEL, "exam_ready": False},
        )
        lang_list.append(
            {
                "code": code,
                "name": spec.name,
                "native_name": spec.native_name,
                "progress": prog,
                "levels": [
                    {
                        "level": lv.level,
                        "cefr": lv.cefr,
                        "label": lv.label,
                        "exam_ref": spec.exam_refs.get(lv.level, ""),
                    }
                    for lv in LEVELS.values()
                ],
            }
        )

    return {
        "language": lang_code,
        "languages": lang_list,
        "progress": progress_map.get(lang_code),
        "scenarios": scenarios,
        "stats": stats,
    }


@router.post("/scenarios")
async def create_scenario(payload: CreateScenarioPayload) -> dict:
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="话题名称不能为空")
    lang_code = payload.language if payload.language in LANGUAGES else "en"
    level = max(1, min(6, payload.level))
    scenario_id = f"custom-{uuid.uuid4().hex[:10]}"
    prompt = payload.system_prompt.strip() or f"Have a natural, engaging conversation about: {title}."

    conn = await get_db()
    try:
        await conn.execute(
            """
            INSERT INTO scenarios (id, title, language, level, system_prompt, is_preset)
            VALUES (?, ?, ?, ?, ?, 0)
            """,
            (scenario_id, title, lang_code, level, prompt),
        )
        await conn.commit()
    finally:
        await conn.close()

    return {
        "id": scenario_id,
        "title": title,
        "language": lang_code,
        "level": level,
        "system_prompt": prompt,
        "is_preset": 0,
    }
