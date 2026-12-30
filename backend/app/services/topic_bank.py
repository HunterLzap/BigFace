from __future__ import annotations

import json
import random
import re
from functools import lru_cache
from pathlib import Path

from ..config import PROJECT_ROOT
from ..levels import LANGUAGES, LEVELS


@lru_cache(maxsize=128)
def _load_topics(language: str, level: int, bank_dir: Path) -> list[dict]:
    topics = []
    try:
        for directory in bank_dir.glob(f"level-{level}_*"):
            path = directory / f"{language}.jsonl"
            if not path.is_file():
                continue
            with path.open(encoding="utf-8-sig") as rows:
                for row in rows:
                    try:
                        topic = json.loads(row)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(topic, dict) and isinstance(topic.get("title_zh"), str) and topic["title_zh"].strip():
                        topics.append(topic)
    except (OSError, UnicodeError):
        return []
    return topics


def topics_for_level(language: str, level: int) -> list[dict]:
    if language not in LANGUAGES or level not in LEVELS:
        return []
    return _load_topics(language, level, PROJECT_ROOT / "topic_bank")


@lru_cache(maxsize=64)
def _topic_index(language: str, level: int) -> dict:
    return {t["id"]: t for t in topics_for_level(language, level)}


def get_topic_by_id(topic_id: str) -> dict | None:
    match = re.fullmatch(r"([a-z]+)-l([1-6])-[0-9]+", topic_id)
    if not match or match[1] not in LANGUAGES:
        return None
    return _topic_index(match[1], int(match[2])).get(topic_id)


def get_featured_topics(language: str, level: int, limit: int = 6) -> list[dict]:
    pool = sorted(topics_for_level(language, level), key=lambda t: not t.get("scene_4w"))
    items = []
    for t in pool[:limit]:
        scene = t.get("scene_4w") or {}
        items.append({
            "id": t["id"], "title": t["title_zh"], "scene_label": t.get("scene") or t["title_zh"],
            "who": scene.get("who", ""), "where": scene.get("where", ""), "goal": scene.get("goal", ""),
        })
    return items


def extract_stuck_lines(topic: dict, limit: int = 3) -> list[dict]:
    lines = []
    for item in topic.get("stuck_lines") or []:
        if isinstance(item, str):
            item = {"text": item}
        if isinstance(item, dict):
            text = (item.get("text") or item.get("phrase") or "").strip()
            if text:
                lines.append({"text": text, "zh": (item.get("zh") or "").strip()})
    return lines[:limit]


def is_random_topic_request(text: str) -> bool:
    # Match the whole request so “推荐一个关于量子物理的话题” keeps its subject.
    text = re.sub(r"[\s，。！？,.!?]+", "", text.casefold())
    return not text or bool(re.fullmatch(
        r"(?:请|帮我|给我|那就|还是|我|你|再|这个|咱们|我们)*"
        r"(?:随便聊聊|随便聊|随便|随机|你来定|你来选|定|选|推荐|不知道聊什么|不知道|"
        r"换|来|不喜欢|都可以|都行|都好|无所谓|anything|surpriseme|youchoose)"
        r"(?:一?个|一下|新的|别的|其他的|生活|话题|主题|场景|聊聊|聊什么|吧|啊|呀|呢|可以吗)*",
        text,
    ))


def _keywords(query: str) -> list[str]:
    query = re.sub(
        r"^(?:请|帮我|给我|你|我|想要|想|要|试试|练习|练|聊聊|聊|推荐|换成|改成|换|来|一个|个|关于|去|在)+"
        r"|(?:的话题|话题|的场景|场景|吧|一下)$", "", query.strip(" ，。？！,.!?").casefold()
    )
    terms = []
    for word in re.findall(r"[一-鿿]+|[^\W_一-鿿]+", query):
        if word in {"a", "an", "the", "to", "i", "want", "talk", "about", "please", "at", "in"}:
            continue
        if re.fullmatch(r"[一-鿿]+", word):
            terms.extend(word[i:i + 2] for i in range(len(word) - 1))
        elif len(word) >= 2:
            terms.append(word)
    return terms


_SYNONYMS = {
    "点餐": ("点单", "点菜", "点一份", "点汤"),
    "点单": ("点餐", "点菜", "点饮料", "点一杯"),
    "租房": ("看房", "租屋"),
    "coffee": ("咖啡", "café", "cafe"),
    "rent": ("租房", "rental"),
    "renting": ("租房", "rental"),
    "apartment": ("公寓", "租房"),
    "shop": ("商店", "咖啡店"),
    "refund": ("退货", "退款"),
}


def _score(topic: dict, terms: list[str]) -> int:
    scene = topic.get("scene_4w") or {}
    fields = (
        (6, (topic["title_zh"], topic.get("title_target"))),
        (5, (topic.get("situation_zh"),)),
        (4, (scene.get("who"), scene.get("goal"))),
        (3, (topic.get("domain"), topic.get("exam_tags"))),
        (2, (topic.get("scene"),)),
        (1, (scene.get("where"), scene.get("obstacle"))),
    )
    texts = [(weight, " ".join(str(v) for v in values if v).casefold()) for weight, values in fields]
    scores = [
        next((weight for weight, text in texts
              if any(key in text for key in (term, *_SYNONYMS.get(term, ())))), 0)
        for term in terms
    ]
    # A location alone or a few incidental overlapping characters are insufficient.
    if max(scores) < 3 and not (len(terms) >= 2 and all(score == 2 for score in scores)):
        return 0
    if sum(bool(s) for s in scores) * 3 < len(terms) * 2:
        return 0
    return sum(scores)


def pick_topic(
    language: str, level: int, user_query: str = "", exclude_titles: set[str] | None = None,
    bank_dir: Path | None = None,
) -> dict | None:
    if not re.fullmatch(r"[a-zA-Z-]+", language):
        return None
    pool = _load_topics(language, level, bank_dir or PROJECT_ROOT / "topic_bank")
    if not pool:
        return None
    if exclude_titles:
        pool = [t for t in pool if t["title_zh"] not in exclude_titles] or pool
    if is_random_topic_request(user_query):
        return random.choice([t for t in pool if t.get("scene_4w")] or pool)
    terms = _keywords(user_query)
    if not terms:
        return None
    ranked = [(_score(t, terms), t) for t in pool]
    best = max(score for score, _ in ranked)
    return random.choice([t for score, t in ranked if score == best]) if best else None


def format_topic_for_roleplay(topic: dict) -> tuple[str, str, str, str]:
    title = topic["title_zh"].strip()[:24]
    scene = topic.get("scene_4w") or {}
    instructions = ["Stay in character. Never speak for the learner."]
    if scene:
        for label, key in (("Your role", "who"), ("Location", "where"),
                           ("Learner's goal", "goal"), ("Obstacle", "obstacle")):
            if scene.get(key):
                instructions.append(f"{label}: {scene[key][:100]}.")
    else:
        instructions.append(f"Scenario: {(topic.get('situation_zh') or title)[:160]}.")
    ladder = topic.get("question_ladder") or {}
    questions = [ladder[k][0][:120] for k in ("warm_up", "describe", "opinion", "extend") if ladder.get(k)]
    if questions:
        instructions.append("Adapt these follow-ups in order, one at a time: " + " → ".join(questions))
    phrases = [p["phrase"][:70] for p in (topic.get("useful_phrases") or [])[:3] if p.get("phrase")]
    if phrases:
        instructions.append("If stuck, cue the learner with: " + " / ".join(phrases))
    first = (topic.get("sample_dialogue") or [{}])[0]
    opening = (first.get("text") or "").strip() if first.get("role") == "ai" else ""
    if not opening and "scene_4w" not in topic:
        opening = (topic.get("opening_line") or "").strip()
    confirmation = f"我们来练「{title}」，现在开始吗？"
    return title, " ".join(instructions), confirmation, opening


def get_topic_bank_summary(bank_dir: Path | None = None) -> dict:
    target_dir = bank_dir or (PROJECT_ROOT / "topic_bank")
    target_per_cell = 30
    total = 0
    cells_ready = 0
    levels_summary = []

    for lv in LEVELS.values():
        counts: dict[str, int] = {}
        level_total = 0
        for code in LANGUAGES:
            cnt = len(_load_topics(code, lv.level, target_dir))
            counts[code] = cnt
            level_total += cnt
            if cnt >= target_per_cell:
                cells_ready += 1
        total += level_total
        levels_summary.append(
            {
                "level": lv.level,
                "cefr": lv.cefr,
                "label": lv.label,
                "counts": counts,
                "total": level_total,
            }
        )

    return {
        "total": total,
        "target_per_cell": target_per_cell,
        "cells_ready": cells_ready,
        "cells_total": len(LANGUAGES) * len(LEVELS),
        "languages": [{"code": c, "name": spec.name} for c, spec in LANGUAGES.items()],
        "levels": levels_summary,
    }
