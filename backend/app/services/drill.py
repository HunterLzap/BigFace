from __future__ import annotations

import re
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any

from .topic_bank import get_topic_by_id, topics_for_level


@dataclass(frozen=True)
class DrillQuestion:
    id: str
    language: str
    level: int
    prompt: str
    prompt_zh: str
    sample_answers: tuple[str, ...]
    keywords: tuple[str, ...]


# Curated 0-LLM-Token Q&A drill bank across all 10 languages (reuses cached free Edge-TTS audio)
DRILL_BANK: list[DrillQuestion] = [
    # English
    DrillQuestion("en-1", "en", 1, "Hi there! What can I get for you today?", "你好！今天想点些什么？", ("I would like a coffee, please.", "Can I get a hot latte, please?", "A cup of tea, please."), ("coffee", "latte", "tea", "water", "like", "please", "want", "get")),
    DrillQuestion("en-2", "en", 1, "How is your day going so far?", "你今天过得怎么样？", ("It is going great, thanks!", "Pretty good, just a bit busy.", "Not bad, how about you?"), ("good", "great", "busy", "fine", "nice", "tired", "bad", "thanks")),
    DrillQuestion("en-3", "en", 2, "What do you usually do on weekends?", "你周末通常做什么？", ("I usually relax at home and watch movies.", "I like to hang out with friends.", "I often go hiking or read books."), ("usually", "home", "friends", "movies", "read", "relax", "sleep", "sport", "work")),
    DrillQuestion("en-4", "en", 3, "Could you tell me about a recent movie or book you enjoyed?", "能聊聊你最近喜欢的一部电影或一本书吗？", ("I recently watched a great sci-fi movie.", "I enjoyed a book about history.", "The story was really inspiring."), ("movie", "book", "watched", "read", "story", "great", "liked", "enjoyed", "interesting")),
    # Japanese
    DrillQuestion("ja-1", "ja", 1, "いらっしゃいませ！ご注文はお決まりですか？", "欢迎光临！决定好点什么了吗？", ("コーヒーを一つください。", "ラーメンをお願いします。", "アイスラテをください。"), ("ください", "お願い", "コーヒー", "ラーメン", "ラテ", "お茶", "水")),
    DrillQuestion("ja-2", "ja", 1, "お休みの日はいつも何をしていますか？", "休息日你平时都做什么？", ("家でゆっくり映画を見ます。", "友達と買い物に行きます。", "カフェで本を読みます。"), ("家", "映画", "友達", "本", "買い物", "カフェ", "休み", "寝ます")),
    DrillQuestion("ja-3", "ja", 2, "日本で行ってみたい場所はどこですか？", "你最想去日本的哪个地方？", ("京都に行ってみたいです。", "北海道で美味しいものを食べたいです。", "東京でショッピングしたいです。"), ("京都", "東京", "大阪", "北海道", "行きたい", "食べたい", "場所")),
    # Korean
    DrillQuestion("ko-1", "ko", 1, "어서 오세요! 어떤 음료로 주문하시겠어요?", "欢迎光临！请问想点什么饮品？", ("아이스 아메리카노 한 잔 주세요.", "따뜻한 라떼 주세요.", "녹차 한 잔 부탁해요."), ("주세요", "아메리카노", "라떼", "커피", "차", "한 잔")),
    DrillQuestion("ko-2", "ko", 1, "주말에 보통 뭐 해요?", "周末通常做什么？", ("집에서 쉬면서 영화를 봐요.", "친구들을 만나서 밥을 먹어요.", "공원에서 산책해요."), ("집", "영화", "친구", "산책", "쉬", "카페", "먹어요")),
    DrillQuestion("ko-3", "ko", 2, "가장 좋아하는 한국 음식은 뭐예요?", "你最喜欢的韩国料理是什么？", ("김치찌개를 제일 좋아해요.", "삼겹살이 정말 맛있어요.", "비빔밥을 자주 먹어요."), ("좋아해요", "맛있어요", "김치", "삼겹살", "비빔밥", "라면", "치킨")),
    # French
    DrillQuestion("fr-1", "fr", 1, "Bonjour ! Qu'est-ce que je vous sers aujourd'hui ?", "你好！今天想点些什么？", ("Je voudrais un café, s'il vous plaît.", "Un croissant et un thé, s'il vous plaît."), ("voudrais", "café", "thé", "croissant", "eau", "plaît")),
    DrillQuestion("fr-2", "fr", 1, "Qu'est-ce que tu fais le week-end ?", "你周末一般做什么？", ("Je me repose à la maison.", "Je sors avec mes amis.", "J'aime lire et regarder des films."), ("maison", "amis", "films", "lire", "repose", "sport")),
    DrillQuestion("fr-3", "fr", 2, "Quel pays aimerais-tu visiter ?", "你想去哪个国家旅行？", ("J'aimerais visiter la France.", "Je veux aller au Japon.", "J'adore voyager en Italie."), ("visiter", "France", "Japon", "Italie", "voyager", "aller")),
    # German
    DrillQuestion("de-1", "de", 1, "Guten Tag! Was möchten Sie bestellen?", "你好！请问您想点些什么？", ("Ich möchte bitte einen Kaffee.", "Ein Wasser und ein Brot, bitte."), ("möchte", "Kaffee", "Tee", "Wasser", "bitte", "Bier")),
    DrillQuestion("de-2", "de", 1, "Was machst du gern in deiner Freizeit?", "你空闲时间喜欢做什么？", ("Ich lese gern Bücher.", "Ich treffe mich mit Freunden.", "Ich höre gern Musik."), ("lese", "Musik", "Freunden", "Sport", "Filme", "gern")),
    DrillQuestion("de-3", "de", 2, "Wie war dein Tag heute?", "你今天过得怎么样？", ("Mein Tag war sehr gut, danke!", "Ein bisschen stressig, aber gut."), ("gut", "schön", "stressig", "müde", "danke", "super")),
    # Spanish
    DrillQuestion("es-1", "es", 1, "¡Hola! ¿Qué te pongo hoy?", "你好！今天来点什么？", ("Quiero un café con leche, por favor.", "Me pones un agua, por favor."), ("café", "agua", "té", "quiero", "favor", "leche")),
    DrillQuestion("es-2", "es", 1, "¿Qué haces normalmente los fines de semana?", "你周末通常做什么？", ("Descanso en casa y veo películas.", "Salgo con mis amigos."), ("casa", "amigos", "películas", "descanso", "salgo", "leer")),
    DrillQuestion("es-3", "es", 2, "¿Cuál es tu comida favorita?", "你最喜欢的食物是什么？", ("Me encanta la paella.", "Mi comida favorita son los tacos."), ("encanta", "gusta", "comida", "paella", "tacos", "pizza")),
    # Italian
    DrillQuestion("it-1", "it", 1, "Buongiorno! Cosa desidera prendere?", "早上好！您想点些什么？", ("Vorrei un cappuccino, per favore.", "Un espresso e un cornetto, grazie."), ("vorrei", "caffè", "cappuccino", "espresso", "acqua", "favore", "grazie")),
    DrillQuestion("it-2", "it", 1, "Cosa fai di solito nel tempo libero?", "你空闲时通常做什么？", ("Guardo film e ascolto musica.", "Esco con gli amici."), ("film", "musica", "amici", "leggo", "casa", "sport")),
    DrillQuestion("it-3", "it", 2, "Qual è la tua città preferita?", "你最喜欢的城市是哪座？", ("La mia città preferita è Roma.", "Mi piace molto Firenze."), ("Roma", "Milano", "Firenze", "piace", "città", "bella")),
    # Russian
    DrillQuestion("ru-1", "ru", 1, "Здравствуйте! Что вы будете заказывать?", "您好！请问您想点些什么？", ("Мне, пожалуйста, один кофе.", "Я буду чай и десерт."), ("кофе", "чай", "вода", "пожалуйста", "буду", "хочу")),
    DrillQuestion("ru-2", "ru", 1, "Что ты обычно делаешь на выходных?", "你周末通常做什么？", ("Я отдыхаю дома и смотрю фильмы.", "Я встречаюсь с друзьями."), ("дома", "фильмы", "друзьями", "отдыхаю", "читаю", "гуляю")),
    DrillQuestion("ru-3", "ru", 2, "Как прошёл твой день?", "你今天过得怎么样？", ("Отлично, спасибо!", "Немного устал, но всё хорошо."), ("отлично", "хорошо", "спасибо", "нормально", "устал")),
    # Portuguese
    DrillQuestion("pt-1", "pt", 1, "Olá! O que vai pedir hoje?", "你好！今天想点些什么？", ("Quero um café, por favor.", "Pode ser um suco de laranja."), ("café", "água", "suco", "quero", "favor", "obrigado")),
    DrillQuestion("pt-2", "pt", 1, "O que você gosta de fazer no fim de semana?", "你周末喜欢做什么？", ("Gosto de descansar em casa.", "Saio com os meus amigos."), ("casa", "amigos", "filmes", "descansar", "praia", "ler")),
    DrillQuestion("pt-3", "pt", 2, "Como está sendo o seu dia?", "你今天过得怎么样？", ("Está sendo ótimo, obrigado!", "Um pouco corrido, mas tudo bem."), ("ótimo", "bom", "bem", "obrigado", "corrido")),
    # Thai
    DrillQuestion("th-1", "th", 1, "สวัสดีค่ะ รับอะไรดีคะ", "你好，请问要来点什么？", ("ขอกาแฟเย็นหนึ่งแก้วครับ", "เอาชาไทยหนึ่งแก้วค่ะ"), ("กาแฟ", "ชา", "น้ำ", "ขอ", "เอา", "ครับ", "ค่ะ")),
    DrillQuestion("th-2", "th", 1, "วันหยุดคุณชอบทำอะไรคะ", "放假时你喜欢做什么？", ("ชอบพักผ่อนอยู่บ้านและดูหนังครับ", "ไปเที่ยวกับเพื่อนค่ะ"), ("บ้าน", "หนัง", "เพื่อน", "เที่ยว", "พักผ่อน", "ชอบ")),
    DrillQuestion("th-3", "th", 2, "อาหารไทยที่ชอบที่สุดคืออะไรคะ", "你最喜欢的泰国菜是什么？", ("ชอบผัดไทยมากที่สุดครับ", "ต้มยำกุ้งอร่อยมากค่ะ"), ("ผัดไทย", "ต้มยำ", "อร่อย", "ชอบ", "ข้าว")),
]

DRILL_BY_ID: dict[str, DrillQuestion] = {q.id: q for q in DRILL_BANK}


def _topic_question(topic: dict) -> DrillQuestion | None:
    dialogue = topic.get("sample_dialogue") or []
    if len(dialogue) < 2 or dialogue[0]["role"] != "ai" or dialogue[1]["role"] != "user":
        return None
    prompt, answer = (line["text"].strip() for line in dialogue[:2])
    if not prompt or not answer or max(len(prompt), len(answer)) > 120:
        return None
    words = sorted(dict.fromkeys(_normalize(answer).split()), key=len, reverse=True)
    if not words:
        return None
    return DrillQuestion(
        "tb:" + topic["id"], topic["language"], topic["level"], prompt,
        dialogue[0].get("zh") or topic.get("situation_zh") or topic["title_zh"], (answer,), tuple(words[:4]),
    )


def get_drill_question(question_id: str) -> DrillQuestion | None:
    if question_id.startswith("tb:"):
        topic = get_topic_by_id(question_id[3:])
        return _topic_question(topic) if topic else None
    return DRILL_BY_ID.get(question_id)


def get_drills_for_language(language: str, level: int = 1) -> list[dict[str, Any]]:
    items = [q for q in DRILL_BANK if q.language == language]
    if not items:
        items = [q for q in DRILL_BANK if q.language == "en"]
    # Sort closest to requested level first
    items.sort(key=lambda q: (abs(q.level - level), q.level))
    bank = []
    for topic in topics_for_level(language, level):
        question = _topic_question(topic)
        if question:
            bank.append(question)
        if len(bank) == 3:
            break
    return [
        {
            "id": q.id,
            "keywords": list(q.keywords),
            "language": q.language,
            "level": q.level,
            "prompt": q.prompt,
            "prompt_zh": q.prompt_zh,
            "sample_answer": q.sample_answers[0],
        }
        for q in (bank + items)[:3]
    ]


def _normalize(text: str) -> str:
    return re.sub(r"[^\w\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0e00-\u0e7f]+", " ", text.lower()).strip()


def score_drill_answer(question_id: str, transcript: str) -> dict[str, Any]:
    """
    Pure local 0-LLM-Token scoring (like Duolingo's classic speaking exercises):
    Combines keyword relevance + sequence similarity against reference answers + utterance completeness.
    """
    q = get_drill_question(question_id)
    if not q:
        raise KeyError("题目不存在")

    norm_user = _normalize(transcript)
    if not norm_user:
        return {
            "score": 0,
            "passed": False,
            "transcript": transcript,
            "sample_answer": q.sample_answers[0],
            "feedback_zh": "没有识别到语音，再试一次",
        }

    # 1. Best similarity against sample answers
    best_sim = max(
        SequenceMatcher(None, norm_user, _normalize(ans)).ratio()
        for ans in q.sample_answers
    )

    # 2. Keyword hit ratio (checks topical relevance even if learner phrased it creatively)
    hits = sum(1 for kw in q.keywords if kw.lower() in norm_user)
    kw_score = min(1.0, hits / 2.0)

    # 3. Completeness bonus for speaking a reasonable phrase
    compact_len = len(norm_user.replace(" ", ""))
    completeness = min(1.0, compact_len / 10.0)

    raw = best_sim * 55 + kw_score * 30 + completeness * 15
    score = int(round(min(100, max(20, raw))))
    passed = score >= 60

    if score >= 85:
        feedback = "表达很自然！"
    elif passed:
        feedback = "意思清楚，可以再看看参考说法"
    else:
        feedback = "可以试着照着参考句再说一遍"

    return {
        "score": score,
        "passed": passed,
        "transcript": transcript.strip(),
        "sample_answer": q.sample_answers[0],
        "feedback_zh": feedback,
    }
