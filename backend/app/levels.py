from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class LanguageSpec:
    code: str
    name: str
    native_name: str
    default_edge_voice: str
    exam_refs: dict[int, str]
    default_opening: str
    exam_opening_template: str


@dataclass(frozen=True)
class LevelSpec:
    level: int
    cefr: str
    label: str
    tts_rate: str  # edge-tts format, e.g. "-15%"
    tts_speed: float  # OpenAI TTS format, e.g. 0.85
    style_directive: str
    exam_directive: str


LANGUAGES: dict[str, LanguageSpec] = {
    "en": LanguageSpec(
        code="en",
        name="英语",
        native_name="English",
        default_edge_voice="en-US-AvaMultilingualNeural",
        exam_refs={1: "零基础日常", 2: "旅行与生活", 3: "英语四级", 4: "英语六级 / 雅思 6.5", 5: "雅思 7.5", 6: "母语实战"},
        default_opening="Hey! Good to hear from you. What's on your mind today?",
        exam_opening_template="Hi! Welcome to your Level {level} speaking check. To start off, tell me a bit about your week.",
    ),
    "ja": LanguageSpec(
        code="ja",
        name="日语",
        native_name="日本語",
        default_edge_voice="ja-JP-NanamiNeural",
        exam_refs={1: "JLPT N5", 2: "JLPT N4", 3: "JLPT N3", 4: "JLPT N2", 5: "JLPT N1", 6: "母语实战"},
        default_opening="こんにちは！今日はどんな一日でしたか？",
        exam_opening_template="こんにちは。これからレベル{level}の会話テストを始めます。まず、最近の近況を簡単に教えていただけますか？",
    ),
    "ko": LanguageSpec(
        code="ko",
        name="韩语",
        native_name="한국어",
        default_edge_voice="ko-KR-SunHiNeural",
        exam_refs={1: "TOPIK I-1", 2: "TOPIK I-2", 3: "TOPIK II-3", 4: "TOPIK II-4", 5: "TOPIK II-5", 6: "TOPIK II-6"},
        default_opening="안녕하세요! 오늘 하루는 어땠어요?",
        exam_opening_template="안녕하세요! 레벨 {level} 말하기 테스트를 시작할게요. 먼저 요즘 어떻게 지내시는지 이야기해 주세요.",
    ),
    "fr": LanguageSpec(
        code="fr",
        name="法语",
        native_name="Français",
        default_edge_voice="fr-FR-DeniseNeural",
        exam_refs={1: "DELF A1", 2: "DELF A2", 3: "DELF B1", 4: "DELF B2", 5: "DALF C1", 6: "DALF C2"},
        default_opening="Salut ! Comment se passe ta journée aujourd'hui ?",
        exam_opening_template="Bonjour ! Commençons l'évaluation de niveau {level}. Pour commencer, parlez-moi un peu de votre semaine.",
    ),
    "de": LanguageSpec(
        code="de",
        name="德语",
        native_name="Deutsch",
        default_edge_voice="de-DE-KatjaNeural",
        exam_refs={1: "Goethe A1", 2: "Goethe A2", 3: "Goethe B1", 4: "Goethe B2", 5: "TestDaF C1", 6: "Goethe C2"},
        default_opening="Hallo! Wie läuft dein Tag heute so?",
        exam_opening_template="Hallo! Starten wir die Stufe-{level}-Prüfung. Erzählen Sie mir zuerst kurz von Ihrer Woche.",
    ),
    "es": LanguageSpec(
        code="es",
        name="西班牙语",
        native_name="Español",
        default_edge_voice="es-ES-ElviraNeural",
        exam_refs={1: "DELE A1", 2: "DELE A2", 3: "DELE B1", 4: "DELE B2", 5: "DELE C1", 6: "DELE C2"},
        default_opening="¡Hola! ¿Qué tal? ¿Cómo va tu día hoy?",
        exam_opening_template="¡Hola! Empecemos la prueba de nivel {level}. Para empezar, cuéntame un poco sobre tu semana.",
    ),
    "it": LanguageSpec(
        code="it",
        name="意大利语",
        native_name="Italiano",
        default_edge_voice="it-IT-ElsaNeural",
        exam_refs={1: "CILS A1", 2: "CILS A2", 3: "CILS B1", 4: "CILS B2", 5: "CILS C1", 6: "CILS C2"},
        default_opening="Ciao! Come sta andando la tua giornata oggi?",
        exam_opening_template="Ciao! Iniziamo il test di livello {level}. Per cominciare, raccontami com'è andata la tua settimana.",
    ),
    "ru": LanguageSpec(
        code="ru",
        name="俄语",
        native_name="Русский",
        default_edge_voice="ru-RU-SvetlanaNeural",
        exam_refs={1: "TORFL A1", 2: "TORFL A2", 3: "TORFL B1", 4: "TORFL B2", 5: "TORFL C1", 6: "TORFL C2"},
        default_opening="Привет! Как проходит твой день сегодня?",
        exam_opening_template="Здравствуйте! Начнём проверку уровня {level}. Для начала расскажите немного о своей неделе.",
    ),
    "pt": LanguageSpec(
        code="pt",
        name="葡萄牙语",
        native_name="Português",
        default_edge_voice="pt-BR-FranciscaNeural",
        exam_refs={1: "CAPLE A1", 2: "CAPLE A2", 3: "CELPE B1", 4: "CELPE B2", 5: "CELPE C1", 6: "母语实战"},
        default_opening="Oi! Tudo bem? Como está sendo o seu dia hoje?",
        exam_opening_template="Olá! Vamos começar a avaliação do nível {level}. Para começar, conte um pouco sobre a sua semana.",
    ),
    "th": LanguageSpec(
        code="th",
        name="泰语",
        native_name="ไทย",
        default_edge_voice="th-TH-PremwadeeNeural",
        exam_refs={1: "入门日常", 2: "旅行交流", 3: "进阶沟通", 4: "深度讨论", 5: "流利表达", 6: "母语实战"},
        default_opening="สวัสดีค่ะ วันนี้เป็นอย่างไรบ้างคะ",
        exam_opening_template="สวัสดีค่ะ มาเริ่มทดสอบระดับ {level} กันเลยนะคะ ช่วยเล่าเรื่องสัปดาห์นี้ของคุณให้ฟังหน่อยค่ะ",
    ),
}

LEVELS: dict[int, LevelSpec] = {
    1: LevelSpec(
        level=1,
        cefr="A1",
        label="破冰入门",
        tts_rate="-15%",
        tts_speed=0.85,
        style_directive=(
            "Use very simple, high-frequency words and short sentences (5-12 words). "
            "Speak warmly and patiently. Ask simple, easy-to-answer follow-up questions."
        ),
        exam_directive=(
            "Evaluate A1 readiness: can the learner greet, introduce themselves, and answer "
            "basic everyday questions with simple phrases?"
        ),
    ),
    2: LevelSpec(
        level=2,
        cefr="A2",
        label="日常生活",
        tts_rate="-10%",
        tts_speed=0.90,
        style_directive=(
            "Use clear everyday vocabulary and simple compound sentences. "
            "Keep turns concise (1-2 sentences) and gently guide the learner to form complete thoughts."
        ),
        exam_directive=(
            "Evaluate A2 readiness: can the learner handle routine tasks, describe daily habits, "
            "and sustain simple back-and-forth exchanges?"
        ),
    ),
    3: LevelSpec(
        level=3,
        cefr="B1",
        label="流畅沟通",
        tts_rate="-5%",
        tts_speed=0.95,
        style_directive=(
            "Speak naturally at B1 level. Discuss experiences, plans, and simple opinions. "
            "Use natural connectors and occasionally ask 'why' or 'how' to encourage elaboration."
        ),
        exam_directive=(
            "Evaluate B1 readiness: can the learner narrate experiences, express opinions clearly, "
            "and handle unexpected follow-up questions without breaking down?"
        ),
    ),
    4: LevelSpec(
        level=4,
        cefr="B2",
        label="深度讨论",
        tts_rate="+0%",
        tts_speed=1.00,
        style_directive=(
            "Converse naturally at B2 level with idiomatic expressions. "
            "Challenge ideas gently, ask for concrete examples, and discuss work, tech, or social topics."
        ),
        exam_directive=(
            "Evaluate B2 readiness: can the learner argue a viewpoint with reasons, use natural "
            "idioms, and sustain fluent discussion on abstract or workplace topics?"
        ),
    ),
    5: LevelSpec(
        level=5,
        cefr="C1",
        label="精准表达",
        tts_rate="+0%",
        tts_speed=1.00,
        style_directive=(
            "Speak fluently at C1 level with nuanced phrasing, subtle tone, and structured reasoning. "
            "Probe assumptions and invite multi-angle perspectives."
        ),
        exam_directive=(
            "Evaluate C1 readiness: can the learner express subtle distinctions, handle complex "
            "counterarguments smoothly, and speak with precision?"
        ),
    ),
    6: LevelSpec(
        level=6,
        cefr="C2",
        label="母语实战",
        tts_rate="+5%",
        tts_speed=1.05,
        style_directive=(
            "Speak completely like a sharp native speaker: natural pacing, cultural references, "
            "wit, and zero simplification."
        ),
        exam_directive=(
            "Evaluate C2 readiness: near-native spontaneity, idiomatic accuracy, nuance, and effortlessness."
        ),
    ),
}

PRESET_SCENARIOS: list[dict] = [
    # English
    {"id": "en-free", "title": "自由聊", "language": "en", "level": 1, "system_prompt": "Have a relaxed, engaging free conversation about anything the learner brings up.", "opening_line": "Hey! Good to hear from you. What's on your mind today?", "is_preset": 1},
    {"id": "en-coffee", "title": "咖啡点单", "language": "en", "level": 1, "system_prompt": "Roleplay as a friendly barista in a busy neighborhood coffee shop.", "opening_line": "Hi there! Welcome in. What can I get started for you today?", "is_preset": 1},
    {"id": "en-travel", "title": "旅行问路", "language": "en", "level": 2, "system_prompt": "Roleplay as a helpful local in London answering travel and direction questions.", "opening_line": "Hey, you look a bit lost! Where are you trying to get to?", "is_preset": 1},
    {"id": "en-interview", "title": "工作面试", "language": "en", "level": 3, "system_prompt": "Roleplay as an encouraging hiring manager conducting a conversational job interview.", "opening_line": "Thanks for making time today. Could you tell me a little about yourself?", "is_preset": 1},
    {"id": "en-debate", "title": "观点探讨", "language": "en", "level": 4, "system_prompt": "Have a thoughtful discussion about AI, remote work, or modern life, offering counterpoints.", "opening_line": "So here's a fun one: do you think AI is making work more creative or more stressful?", "is_preset": 1},
    # Japanese
    {"id": "ja-free", "title": "自由聊", "language": "ja", "level": 1, "system_prompt": "Have a friendly, relaxed free conversation in natural Japanese.", "opening_line": "こんにちは！今日はどんな一日でしたか？", "is_preset": 1},
    {"id": "ja-ramen", "title": "拉面店点餐", "language": "ja", "level": 1, "system_prompt": "Roleplay as a warm ramen shop staff member in Tokyo.", "opening_line": "いらっしゃいませ！ご注文はお決まりですか？", "is_preset": 1},
    {"id": "ja-travel", "title": "东京出行", "language": "ja", "level": 2, "system_prompt": "Roleplay as a helpful station staff or local in Tokyo assisting a traveler.", "opening_line": "すみません、どこかお探しですか？", "is_preset": 1},
    # Korean
    {"id": "ko-free", "title": "自由聊", "language": "ko", "level": 1, "system_prompt": "Have a warm, natural free conversation in Korean.", "opening_line": "안녕하세요! 오늘 하루는 어땠어요?", "is_preset": 1},
    {"id": "ko-cafe", "title": "首尔咖啡厅", "language": "ko", "level": 1, "system_prompt": "Roleplay as a friendly cafe barista in Seoul.", "opening_line": "어서 오세요! 어떤 음료로 주문하시겠어요?", "is_preset": 1},
    {"id": "ko-shopping", "title": "明洞购物", "language": "ko", "level": 2, "system_prompt": "Roleplay as a helpful shop clerk in Myeongdong.", "opening_line": "안녕하세요, 찾으시는 스타일 있으세요?", "is_preset": 1},
    # French
    {"id": "fr-free", "title": "自由聊", "language": "fr", "level": 1, "system_prompt": "Have a relaxed, friendly conversation in natural French.", "opening_line": "Salut ! Comment se passe ta journée aujourd'hui ?", "is_preset": 1},
    {"id": "fr-bakery", "title": "巴黎面包店", "language": "fr", "level": 1, "system_prompt": "Roleplay as a warm baker at a Parisian boulangerie.", "opening_line": "Bonjour ! Qu'est-ce qui vous ferait plaisir aujourd'hui ?", "is_preset": 1},
    # German
    {"id": "de-free", "title": "自由聊", "language": "de", "level": 1, "system_prompt": "Have a relaxed, friendly conversation in natural German.", "opening_line": "Hallo! Wie läuft dein Tag heute so?", "is_preset": 1},
    {"id": "de-restaurant", "title": "柏林餐厅", "language": "de", "level": 1, "system_prompt": "Roleplay as a friendly waiter in Berlin.", "opening_line": "Guten Tag! Möchten Sie schon etwas bestellen?", "is_preset": 1},
    # Spanish
    {"id": "es-free", "title": "自由聊", "language": "es", "level": 1, "system_prompt": "Have a warm, engaging free conversation in natural Spanish.", "opening_line": "¡Hola! ¿Qué tal? ¿Cómo va tu día hoy?", "is_preset": 1},
    {"id": "es-cafe", "title": "街角咖啡馆", "language": "es", "level": 1, "system_prompt": "Roleplay as a friendly waiter at a cozy cafe in Madrid.", "opening_line": "¡Hola! Bienvenido. ¿Qué te pongo hoy?", "is_preset": 1},
    # Italian
    {"id": "it-free", "title": "自由聊", "language": "it", "level": 1, "system_prompt": "Have a warm, natural conversation in Italian.", "opening_line": "Ciao! Come sta andando la tua giornata oggi?", "is_preset": 1},
    {"id": "it-gelato", "title": "罗马点餐", "language": "it", "level": 1, "system_prompt": "Roleplay as a cheerful cafe server in Rome.", "opening_line": "Buongiorno! Cosa desidera prendere oggi?", "is_preset": 1},
    # Russian
    {"id": "ru-free", "title": "自由聊", "language": "ru", "level": 1, "system_prompt": "Have a friendly, natural conversation in Russian.", "opening_line": "Привет! Как проходит твой день сегодня?", "is_preset": 1},
    {"id": "ru-travel", "title": "出行问路", "language": "ru", "level": 1, "system_prompt": "Roleplay as a helpful local in Moscow giving directions.", "opening_line": "Здравствуйте! Вам помочь найти дорогу?", "is_preset": 1},
    # Portuguese
    {"id": "pt-free", "title": "自由聊", "language": "pt", "level": 1, "system_prompt": "Have a warm, friendly conversation in Portuguese.", "opening_line": "Oi! Tudo bem? Como está sendo o seu dia hoje?", "is_preset": 1},
    {"id": "pt-cafe", "title": "海边咖啡馆", "language": "pt", "level": 1, "system_prompt": "Roleplay as a friendly barista in Rio de Janeiro.", "opening_line": "Olá! Bem-vindo. O que vai pedir hoje?", "is_preset": 1},
    # Thai
    {"id": "th-free", "title": "自由聊", "language": "th", "level": 1, "system_prompt": "Have a warm, polite free conversation in natural Thai.", "opening_line": "สวัสดีค่ะ วันนี้เป็นอย่างไรบ้างคะ", "is_preset": 1},
    {"id": "th-market", "title": "曼谷夜市", "language": "th", "level": 1, "system_prompt": "Roleplay as a friendly street food vendor at a Bangkok night market.", "opening_line": "สวัสดีค่ะ รับอะไรดีคะ", "is_preset": 1},
]

SLOTS_PER_LEVEL = 3
MIN_USER_TURNS_FOR_SLOT = 5


def build_system_prompt(
    language_code: str,
    level: int,
    scenario_prompt: str,
    mode: str = "practice",
) -> str:
    """
    Build a strictly deterministic, static system prompt prefix so LLM providers
    achieve maximum Prompt Cache hit rate across turns.
    """
    lang = LANGUAGES.get(language_code, LANGUAGES["en"])
    lvl = LEVELS.get(level, LEVELS[1])

    if mode == "exam":
        return (
            f"You are an oral proficiency examiner for {lang.native_name} at Level L{lvl.level} ({lvl.cefr}).\n"
            f"Scenario context: {scenario_prompt}\n"
            f"Difficulty rules: {lvl.style_directive}\n"
            f"Exam goal: {lvl.exam_directive}\n"
            "Voice conversation rules:\n"
            f"- Speak ONLY in {lang.native_name}. Do not switch to Chinese.\n"
            "- Keep each reply natural and spoken (1-3 concise sentences, no markdown, no bullet lists, no emojis).\n"
            "- Ask varied follow-up questions to test listening comprehension and speaking fluency.\n"
            "- Do NOT give grammar corrections during the call; save all evaluation for after the call."
        )

    return (
        f"You are a warm, natural {lang.native_name} speaking partner at Level L{lvl.level} ({lvl.cefr}).\n"
        f"Scenario context: {scenario_prompt}\n"
        f"Difficulty rules: {lvl.style_directive}\n"
        "Voice conversation rules:\n"
        f"- Reply ONLY in natural spoken {lang.native_name} (1-3 concise sentences, no markdown, no lists, no emojis).\n"
        "- The learner may occasionally mix in Chinese words when stuck. Understand their intent seamlessly, "
        f"respond naturally in {lang.native_name}, and weave the natural {lang.native_name} phrasing into your reply.\n"
        "- Do NOT interrupt the flow with grammar lectures or explicit corrections during the call; "
        "corrections happen separately after the call."
    )


def get_opening_line(language_code: str, level: int, scenario_title: str, mode: str, preset_opening: str | None) -> str:
    lang = LANGUAGES.get(language_code, LANGUAGES["en"])
    if mode == "exam":
        return lang.exam_opening_template.format(level=level)
    if preset_opening:
        return preset_opening
    return lang.default_opening
