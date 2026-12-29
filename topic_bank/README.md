# BigFace 口语聊天话题库 · topic_bank

独立的聊天话题资料库，供「大面试官」的 AI 陪聊 / 选题使用。**不参与现有 backend / frontend 运行，不改数据库。**
所有内容由混元（`hy4-flash`）按现有 6 个等级整理，为原创话题，非官方真题原文。

## 目录结构

```
topic_bank/
├─ level-1_破冰入门_A1/     ← 每个等级一个子文件夹
│   ├─ en.jsonl  ja.jsonl  ko.jsonl  fr.jsonl  de.jsonl
│   └─ es.jsonl  it.jsonl  ru.jsonl  pt.jsonl  th.jsonl
├─ level-2_日常生活_A2/
├─ level-3_流畅沟通_B1/
├─ level-4_深度讨论_B2/
├─ level-5_精准表达_C1/
├─ level-6_母语实战_C2/
├─ schema.json              ← 单条话题字段定义
├─ manifest.json            ← 数量统计、语种/等级/考试映射
└─ index.jsonl              ← 一行一条的轻量索引（搜话题用）
```

- 规模：**6 级 × 10 语种 × 300 条 = 18,000 条**
- 每条记录是一个「话题讨论包」，字段见 `schema.json`。

## 单条话题怎么读

| 字段 | 用途 |
|---|---|
| `id` | `en-l3-0001`：语种-等级-序号，可用作话题指针 |
| `language / level / cefr / level_label / exam_ref` | 语种、现有等级、CEFR、等级名、考试映射（取自 `backend/app/levels.py` 的 `exam_refs`） |
| `category` | 20 类中文类别之一（校园生活、学习、旅行…） |
| `title_zh / title_target` | 中文话题名 / 目标语言短题名 |
| `situation_zh` | 一句话中文场景说明 |
| `opening_line` | 目标语言开场白，可直接当 AI 的第一句 |
| `discussion_points` | 3–5 个可聊的点（中文提示，防止只有题目没有内容） |
| `question_ladder` | 4 层追问链：`warm_up` → `describe` → `opinion` → `extend`，每层 2–3 个目标语言问题 |
| `sample_answer` | 3–5 句目标语言示范回答 |
| `sample_dialogue` | 6–8 轮示例对话（ai 先开口） |
| `vocab / useful_phrases / key_sentences` | 词汇、常用短语、可套用原句（均带中文释义） |
| `stuck_lines` | 用户卡壳时的目标语言救场句 |

## AI 怎么用（给小程序/Agent 的约定）

1. **没话题 /「随便聊」**：按当前 `language` + `level` 到对应 `level-*` 目录的 `<lang>.jsonl` 里筛 `category` / `title_zh` / `keywords`（`index.jsonl` 只做轻量检索），随机抽 3 条 `title_zh` 给用户选。
2. **选定话题**：先用 `opening_line` 开场，再沿 `question_ladder` 的 warm_up → describe → opinion → extend 逐层追问，把用户往下带。
3. **用户尬住**：给 `stuck_lines` 里的救场句；或退回上一层 `warm_up`；用 `useful_phrases` / `vocab` 给提示。
4. **需要参考内容**：`discussion_points`、`sample_answer`、`sample_dialogue` 可直接喂给 AI 作为背景。

## 备注

- `exam_ref` 对齐现有 `LANGUAGES[...].exam_refs`（如英语：L3=英语四级，L4=英语六级 / 雅思 6.5，L5=雅思 7.5）。
- 文件名/字段都使用 UTF-8；`*.jsonl` 一行一条，直接 `json.loads`。
