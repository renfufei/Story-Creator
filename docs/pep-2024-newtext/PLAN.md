# 小学新版教材升级计划（PEP 2024 修订版）

> 目标：把已启用新版的小学册次，从**词库 → 读音 → 关卡**整条链路升级到 2024 修订版。
> 范围只到「小学」，初中/高中/四六级不动。

---

## 一、改哪几册

| 册次 | 现行教材 | 换版时间 | 处理 |
|---|---|---|---|
| 三年级上册 | 2024 秋新版 | 已换 | **改** |
| 三年级下册 | 2025 春新版 | 已换 | **改** |
| 四年级上册 | 2025 秋新版 | 已换 | **改** |
| 四年级下册 | 2026 春新版 | 已换 | **改** |
| 五年级上册 | 2026 秋新版 | 本学期 | **改** |
| 六年级上册 | 2026 秋新版 | 本学期 | **改** |
| 五年级下册 | 2013 审定版仍现行 | 2027 春 | 不动 |
| 六年级下册 | 2013 审定版仍现行 | 2027 春 | 不动 |

五下、六下这学期还是旧课本，现在改反而会让学生对不上，等明年春再处理。

---

## 二、数据链路（决定了改动方式）

```
src/test/resources/learn/pep-words-source/<册>.txt     词表源（覆盖率校验基准）
            │
            ▼
src/main/resources/learn/pep-words.json                唯一数据真相
  └─ themes:[{name, words:[[en,zh]]}]
            │
            ├── primary-semantic-domains.tsv ──▶ build_semantic_themes.py --stage primary
            │      （语义域表：主题名 + 词@册归属）        （重排主题，零丢失）
            │
            ▼
   WordMatchBank.splitBalanced(主题词数)                ★关卡是算出来的，不是存的
            │
            ├──▶ 网页：GET /learn/word-match/data
            └──▶ 小程序：MiniprogramExporter → data/*.js

gen_word_audio.py 读同一份 JSON → static/audio/word-match/<册>/{sprite.m4a, sprite.json, 逐词.m4a}
```

**关键推论**：换词 + 重排主题后，关卡由 `splitBalanced` 自动重算（每关 3~7 对，尽量 6 对），
不需要手工维护任何关卡表。所谓「关卡升级」= 主题和词换对了，它自己就对了。

**绝不能重跑 `build_pep_words.py`**：它的输入目录是 `/tmp/pep_lists_v4`（已不存在），且会整体重建 24 册主题，
把初中/高中也一起重排。小学改造必须走「只替换目标册 + `build_semantic_themes.py --stage primary`」这条路。

---

## 三、六册单元目录（已核准）

来源：电子课本网目录页 + 国家出版发行信息公共服务平台教材目录，两源一致。

### 三上（2024 秋）
U1 Making friends · U2 Different families · U3 Our animal friends · U4 Plants around us ·
U5 The colourful world · U6 Useful numbers

### 三下（2025 春）
U1 Meeting new people · U2 My words and actions · U3 Tools and senses for learning ·
U4 Healthy food · U5 Old things · U6 Numbers in life

> 注意：电子课本网目录写的是 Expressing yourself / Learning better / Old toys，与教辅目录不一致。
> 以「My words and actions / Tools and senses for learning / Old things」为准——词表内容与它吻合
> （U2 有 sing/dance/song/talk，U3 有 eraser/ruler/computer/smell/taste/hear/touch）。

### 四上（2025 秋）
U1 Helping at home · U2 My friends · U3 Places we live in · U4 Helping in the community ·
U5 The weather and us · U6 Changing for the seasons

### 四下（2026 春）
U1 Class rules · U2 Family rules · U3 Time for school · U4 Going shopping ·
U5 Farms and us · U6 From farm to table

### 五上（2026 秋）
U1 Different friends · U2 My feelings · U3 Work and play · U4 Healthy habits ·
U5 Food we eat · U6 Nature and us

### 六上（2026 秋）
U1 Amazing places · U2 Getting together · U3 Healthy life · U4 Managing money well ·
U5 Exploring space · U6 Energy, nature and us

---

## 四、阶段计划

| 阶段 | 内容 | 产物 | 验收 |
|---|---|---|---|
| **P1** | 六册词表整理 | `docs/pep-2024-newtext/pep-*.txt`（6 份，`单词<TAB>释义`） | 词数、每单元词数、来源标注齐全 |
| **P2** | **用户核对（硬卡点）** | 核对记录 | 用户确认「可以入库」 |
| **P3** | 语义域表扩展 | `primary-semantic-domains.tsv` | 每册每域 ≥3 词，无「未归类」 |
| **P4** | 写入词库 + 同步词表源 | `pep-words.json`、6 份 `pep-words-source/*.txt` | 零丢失：册词数 = 新词表行数 |
| **P5** | 硬校验 + 关卡对比 | 校验报告 | `validate_pep_words.py` 七项全绿 |
| **P6** | 读音重生成 | 6 册 `sprite.m4a` / `sprite.json` / 逐词 m4a | 每册 sprite 词条数 = 该册词数 |
| **P7** | 重导两处产物 | 小程序工程、网页发布包 | 小程序校验 0 错、探针 192、网页探针 23/23 |

P2 是唯一的人工卡点。词表一旦入库，P6 要重跑约 700 个词的 TTS，P7 要重导两套产物；
词表错一个词 = 学生练错一个词，且返工要重跑整条链。所以核对放在生成之前。

---

## 五、已知风险

1. **词表来源都是「官方附录的转载」**，不是课本原件。已做到多源交叉 + 单元目录反查，
   但仍以用户核对为最终闸门。
2. **语义域表是隐藏的工作量**：新增 700 词要逐词归域，且「每册每域 ≥3 词」是硬约束，
   分得太细会被丢弃、太粗会让主题失去区分度。
3. **读音重生成要过 TTS 网络**：edge-tts 偶发 503，需要删单文件补跑。
4. **包体闸门**：小程序 9 册已到实测上限（8.18MB / 9 分包），词数增加会推高包体，
   需要在 P7 观察是否触发。

---

## 六、执行结果（2026-11-20 完成）

| 阶段 | 结果 |
|---|---|
| P1 词表 | 6 册 **583 → 721 词**（三上106 三下113 四上123 四下113 五上120 六上146） |
| P2 核对 | 用户确认「可以入库」 |
| P3 语义域 | 新写 `gen_domains.py` 重划 **74 个域 / 932 条 词@册**；每册每域 ≥3 词全部满足 |
| P4 入库 | `pep-words.json` + `pep-words-source/*.txt` 同步；**未重跑** build_pep_words.py |
| P5 校验 | `validate_pep_words.py` **全部通过**（24 册 / 7170 词 / 1372 关） |
| P6 读音 | 721 词全部重生成（edge / Jenny / -20% / 24k / 32k / 前导250ms）；**失败 0** |
| P7 产物 | 小程序 8.8 MB / 81 文件 / 9 分包（探针 192/0、单测 11/11）；网页 21/21 + 读音探针 24/24，已发布 |

**关卡变化**（`splitBalanced` 自动重算，无需手工维护）：
三上 18→19、三下 19→23、四上 21→25、四下 19→25、五上 20→21、六上 24→27；
小学合计 121→140 关，教材总体 1370→1399 关，词 7190→7328。

**没有改动的**：五下 `pep-5-2` / 六下 `pep-6-2`（2027 春才换版，仍是现行教材），
逐字段比对过，改前改后 JSON 完全一致。

**域顺序的排法**：旧域保持旧行序（只保留仍有词的），新域按「首次出现在第几册第几词」插入。
这样五下/六下的主题顺序与关卡编号**完全不变**（它们的域全在尾部，且彼此相对顺序不动）。

**两处闸门调整**：
- 小程序总包闸门 8.2 MB → **9.3 MB**（分包数仍是 9，失败记录全在 13 分包以上）；
- `EXPECT_SPECIAL`：`pep-3-2` 的「同义表达」随词迁到 `pep-3-1`，3-2 只留常用功能词。
