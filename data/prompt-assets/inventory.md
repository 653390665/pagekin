# 提示词资产清单（OpenFic 四轴分类）

扫描 127 → 保留 114 → 剔除 13｜共 402449 字

## 分类方案

| 轴 | 取值 |
|---|---|
| lifecycle_primary（单选，顺序即执行序） | 立项 → 分析与定位 → 设定 → 宏观规划 → 微观规划 → 起草 → 编辑 → 发布 → 元工具 |
| lifecycle_secondary（多选） | 同上一组，表示"也适用" |
| format（互斥） | 通用 / 长篇 / 短篇 |
| domain（题材设定） | 通用 / 克苏鲁 / 宝可梦 / 老福特乙女 / 耽美 / 二次元 |
| mechanism（情节装置，可叠加） | 系统流 / 金手指 / 全民求生 / 基建种田 / 御兽 / 三幕式 / 起承转合 / 黄金三章 / 付费短篇 / 拆书仿写 |
| styles（本地扩展） | 番茄爽文 / 知乎短篇 / 七猫保底 / 口语化 / 去AI味 / 克制文学 |

## 按阶段

### 立项 `concept`（8）— 脑洞、金手指、核心创意、故事方向

| 字数 | 格式 | 题材 | 产出 → 输入 | 装置 | 名称 |
|---|---|---|---|---|---|
| 4676 | short | 通用 | premise → — | — | 猫头鹰-短篇故事脑洞生成（需人机互动,小白勿用） |
| 3374 | long | 通用 | premise → — | system | fire定制脑洞 |
| 2408 | long | 通用 | premise → — | system | 【小飞鸡】五个长篇脑洞任你挑~开书没灵感？用我！ |
| 2231 | universal | 通用 | premise → — | — | 【风华出品】一键融梗换心 |
| 1971 | universal | 通用 | golden-finger → premise | system·golden-finger | 爆款-番茄风【金手指】 |
| 1853 | short | 通用 | premise → — | — | 【小飞鸡】爆款短篇第一步，词条+详细脑洞生成 |
| 1193 | universal | 通用 | premise → — | system·golden-three | 天马-脑洞生成-番茄爆款 |
| 243 | universal | otome | premise → — | — | 【风华出品】老福特脑洞生成器(第一步） |

### 分析与定位 `analysis`（7）— 拆书、拆解例文、提炼机制

| 字数 | 格式 | 题材 | 产出 → 输入 | 装置 | 名称 |
|---|---|---|---|---|---|
| 3114 | long | 通用 | analysis → — | — | 【小飞鸡】长篇拆书器_十章版_ |
| 1513 | universal | 通用 | analysis → — | — | 【风华出品】一键破解爆款小说并生成脑洞(第一步） |
| 1509 | long | 通用 | analysis → — | — | 【风华出品】长篇一键破解爆款小说并生成脑洞(第一步备用版） |
| 1199 | short | 通用 | analysis → — | — | 猫头鹰—短篇拆书 |
| 1089 | short | 通用 | analysis → — | — | 【风华出品】短篇专属一键破解爆款小说并生成脑洞(第一步备用版） |
| 1089 | short | 通用 | analysis → — | — | 【风华出品】短篇专属一键破解爆款小说并生成脑洞(第一步） |
| 415 | universal | 通用 | analysis → — | — | 锅盖拆书《灵光版》 |

### 设定 `setting`（16）— 世界观、世界规则、人物、角色信息卡

| 字数 | 格式 | 题材 | 产出 → 输入 | 装置 | 名称 |
|---|---|---|---|---|---|
| 21309 | long | 通用 | world-rules → premise | system·survival | 【小飞鸡】长篇超宏大世界观 |
| 12011 | long | cthulhu | world-rules → premise | survival·base-building | 沐殇专用克苏鲁世界观 |
| 10035 | long | 通用 | character → premise+world-rules | — | fire角色定制 |
| 8345 | long | 通用 | character → premise+world-rules | — | 【小飞鸡】长篇角色卡生成（支持主角配角双模式） |
| 7371 | long | 通用 | world-rules → premise | survival | fire定制世界观 |
| 6435 | universal | cthulhu | state-maintenance → — | survival·base-building | 沐殇专用克苏鲁配角信息卡 |
| 5432 | universal | cthulhu | state-maintenance → — | survival·base-building | 沐殇专用克苏鲁主角及主角团核心成员信息卡 |
| 4075 | universal | pokemon | state-maintenance → — | survival·base-building | 沐殇专用宝可梦配角信息卡 |
| 3593 | universal | pokemon | state-maintenance → — | beast-taming | 沐殇专用宝可梦主角信息卡 |
| 2427 | universal | pokemon | state-maintenance → — | — | 沐殇专用宝可梦信息卡 |
| 2242 | universal | anime | world-rules → premise | — | lwl-世界观生成 |
| 1927 | universal | pokemon | state-maintenance → — | system | 沐殇专用宝可梦系统信息卡 |
| 1886 | universal | pokemon | character → premise+world-rules | beast-taming | 牧殇角色提示词 |
| 1220 | universal | 通用 | character → premise+world-rules | — | lwl-生成新角色 |
| 513 | universal | 通用 | character → premise+world-rules | — | lwl-生成角色 |
| 247 | universal | 通用 | world-rules → premise | — | 【风华出品】世界观生成器（第二步） |

### 宏观规划 `macro`（19）— 全书结构、卷纲、批量章节规划

| 字数 | 格式 | 题材 | 产出 → 输入 | 装置 | 名称 |
|---|---|---|---|---|---|
| 13503 | long | cthulhu | story-structure → premise+world-rules+character | system·survival | 沐殇专用克苏鲁大纲 |
| 12940 | long | pokemon | story-structure → premise+world-rules+character | system·survival | 沐殇定制大纲 |
| 12309 | long | 通用 | story-structure → premise+world-rules+character | system·survival | 【小飞鸡】长篇通用大纲-万字版 |
| 5131 | long | 通用 | story-structure → premise+world-rules+character | system·survival | 风华长篇大纲测试 |
| 2626 | long | 通用 | story-structure → premise+world-rules+character | — | fire定制大纲 |
| 2551 | short | 通用 | story-structure → premise+world-rules+character | paid-short | 【小飞鸡】爆款短篇第二步，生成短篇小说大纲 |
| 1744 | short | otome | story-structure → premise+world-rules+character | — | 【风华出品】老福特乙女大纲(第二步）④ |
| 1620 | universal | 通用 | story-structure → premise+world-rules+character | three-act | 天马-大纲生成-三幕式 |
| 1405 | universal | cthulhu | plan → story-structure+volume-outline | base-building·rise-fall | 天马-通用章节大纲 |
| 1236 | universal | otome | story-structure → premise+world-rules+character | — | 【风华出品】老福特观影大纲(第二步）③ |
| 807 | short | 通用 | story-structure → premise+world-rules+character | survival | 【风华出品】私有化流程2 |
| 717 | short | 通用 | story-structure → premise+world-rules+character | — | 【风华出品】私有化流程1 |
| 668 | universal | 通用 | story-structure → premise+world-rules+character | survival | lwl-事件生成 |
| 646 | universal | 通用 | story-structure → premise+world-rules+character | — | 天马-大纲生成-设定强化+节奏 |
| 635 | long | 通用 | volume-outline → story-structure | — | 【风华出品】根据卷纲生成15章大纲（第四步） |
| 568 | long | 通用 | volume-outline → story-structure | golden-three | 【风华出品】生成卷纲，并确定总章节数（第三步） |
| 367 | universal | otome | story-structure → premise+world-rules+character | — | 【风华出品】老福特爽文大纲(第二步）① |
| 346 | universal | 通用 | story-structure → premise+world-rules+character | — | 天马-大纲生成-基础版 |
| 344 | universal | otome | story-structure → premise+world-rules+character | — | 【风华出品】老福特耽美大纲(第二步）② |

### 微观规划 `micro`（14）— 细纲、章纲、单章节拍

| 字数 | 格式 | 题材 | 产出 → 输入 | 装置 | 名称 |
|---|---|---|---|---|---|
| 28817 | long | cthulhu | outline → plan+volume-outline | system·survival | 沐殇专用克苏鲁章纲 |
| 19798 | long | cthulhu | outline → plan+volume-outline | system·survival | 沐殇专用克苏鲁细纲 |
| 14471 | universal | pokemon | outline → plan+volume-outline | golden-three·dual-mode | 沐殇专用宝可梦细纲 |
| 13133 | long | 通用 | outline → plan+volume-outline | system·three-act | 【小飞鸡】长篇细纲_一次十章可循环，双模式使用_ |
| 11375 | long | 通用 | outline → plan+volume-outline | three-act·rise-fall | fire定制细纲 |
| 9365 | universal | pokemon | outline → plan+volume-outline | system·golden-three | 沐殇专用宝可梦章纲 |
| 5542 | universal | pokemon | outline → plan+volume-outline | system·golden-three | 沐殇定制细纲 |
| 3551 | short | 通用 | outline → plan+volume-outline | paid-short | 【风华出品】短篇专用大纲生成（第二步） |
| 3414 | long | 通用 | outline → plan+volume-outline | rise-fall·golden-three | fire定制章纲 |
| 3283 | universal | pokemon | outline → plan+volume-outline | system·rise-fall | 沐殇定制章纲 |
| 3092 | long | 通用 | outline → plan+volume-outline | system·rise-fall | 【小飞鸡】长篇通用章纲_剧情点管够_ |
| 2086 | short | 通用 | outline → plan+volume-outline | — | 【风华出品】短篇拆文仿写 |
| 564 | long | 通用 | plan → story-structure+volume-outline | — | lwl-章节列表生成 |
| 495 | short | 通用 | outline → plan+volume-outline | rise-fall·paid-short | 【风华出品】私有化流程3 |

### 起草 `drafting`（28）— 正文、续写、扩写、改写

| 字数 | 格式 | 题材 | 产出 → 输入 | 装置 | 名称 |
|---|---|---|---|---|---|
| 10488 | universal | cthulhu | chapter → outline | survival | 沐殇专用克苏鲁正文 |
| 8097 | universal | pokemon | chapter → outline | — | 沐殇专用宝可梦正文 |
| 6677 | long | 通用 | chapter → outline | system | 【小飞鸡】长篇正文_配套使用_ |
| 6489 | long | pokemon | chapter → outline | system | 沐殇定制正文提示词 |
| 5334 | long | 通用 | chapter → outline | — | fire定制正文 |
| 5112 | short | 通用 | chapter → outline | paid-short | 【小飞鸡】爆款短篇第三步，直出知乎风短篇！五个书名+简介+导语+正文+金句 |
| 4841 | short | 通用 | chapter → outline | paid-short | 【风华出品】私有化流程4 |
| 2460 | long | 通用 | chapter → outline | — | 【小飞鸡】长篇正文~超强口语化推进剧情 |
| 2036 | short | 通用 | chapter → outline | — | 短篇直出 |
| 1950 | long | 通用 | chapter → outline | — | 【风华出品】女频过七猫保底 |
| 1711 | universal | 通用 | chapter → outline | — | 一次一章-【续写】 |
| 1637 | long | 通用 | chapter → outline | — | 【小飞鸡】番茄长篇正文通用 |
| 1555 | universal | 通用 | chapter → outline | — | lwl-顶级提示0.01 |
| 1368 | universal | 通用 | chapter → outline | — | lwl-爆款续写 |
| 1308 | long | 通用 | chapter → outline | — | 【风华出品】自用长篇正文 |
| 1177 | universal | 通用 | chapter → outline | — | 番茄正文过保底 |
| 1175 | short | 通用 | chapter → outline | — | 番茄正文过保底2 |
| 1160 | universal | 通用 | chapter → outline | system·survival | 章纲自适应续写 |
| 1074 | universal | 通用 | chapter → outline | system | 乐乐乐专用正文提示词 |
| 1063 | universal | 通用 | chapter → outline | — | 【风华出品】长短篇通用正文（最后一步） |
| 923 | long | 通用 | chapter → outline | — | 锅盖男频正文直出《灵光版》 |
| 896 | short | 通用 | chapter → outline | paid-short | lwl-爆款短篇仿写与黄金开篇 |
| 812 | short | 通用 | chapter → outline | — | 【风华出品】短篇专用，一键生成正文（第三步） |
| 657 | universal | 通用 | chapter → outline | — | 【风华出品】超强文风自适应续写 |
| 419 | universal | 通用 | chapter → outline | — | 锅盖第一人称短片写作（3500字内）《灵光版》 |
| 347 | universal | otome | chapter → outline | — | 【风华出品】老福特通用正文（第三步） |
| 323 | short | 通用 | chapter → outline | — | 天马-番茄短篇-清澈版 |
| 317 | universal | 通用 | chapter → outline | — | lwl-知乎短文 |

### 编辑 `editing`（11）— 审读、润色、去 AI 味、按意见改

| 字数 | 格式 | 题材 | 产出 → 输入 | 装置 | 名称 |
|---|---|---|---|---|---|
| 4364 | universal | 通用 | revision → chapter | system | 【小飞鸡】正文去AI高频词+润色 |
| 1266 | universal | 通用 | revision → chapter | — | 【风华出品】一键润色降ai 2.0版本 |
| 1178 | universal | 通用 | revision → chapter | — | 【风华出品】一键润色降ai 1.0版本 |
| 927 | universal | 通用 | revision → chapter | — | 【风华出品】黄金手术刀 |
| 865 | short | 通用 | revision → chapter | — | 【风华出品】私有化流程5 |
| 732 | short | 通用 | review → chapter | — | 【风华出品】金牌主编审稿（第一步） |
| 691 | long | 通用 | revision → chapter | — | 锅盖润色扩写，去AI味《灵光版》 |
| 591 | universal | 通用 | revision → chapter | — | lwl-AI润色指令 |
| 587 | universal | 通用 | revision → chapter | — | 【风华出品】对话情绪拉扯增幅器 |
| 274 | universal | 通用 | revision → chapter | — | lwl-网络流行语和热门梗润色 |
| 246 | universal | otome | review → chapter | — | 【风华出品】老福特编辑审稿 |

### 发布 `release`（10）— 书名、简介、导语、章题、发表文案

| 字数 | 格式 | 题材 | 产出 → 输入 | 装置 | 名称 |
|---|---|---|---|---|---|
| 3349 | long | 通用 | book-title → premise | system | fire定制书名+简介 |
| 2510 | universal | 通用 | book-title → premise | system | 【小飞鸡】爆款书名简介策划引擎！ |
| 2385 | short | cthulhu | book-title → premise | system·base-building | 【风华出品】小说起名器（短篇为主） |
| 2241 | universal | cthulhu | book-title → premise | survival·base-building | 沐殇专用克苏鲁简介与书名 |
| 2172 | universal | pokemon | book-synopsis → premise+chapter | system·beast-taming | 沐殇专用宝可梦简介 |
| 1685 | universal | pokemon | book-title → premise | system·beast-taming | 沐殇专用宝可梦书名与简介 |
| 1435 | short | 通用 | publication → chapter | — | 【风华出品】短篇专用导语生成（第四步） |
| 1253 | short | 通用 | publication → chapter | — | 【风华出品】短篇专用导语仿写 |
| 1164 | universal | 通用 | book-synopsis → premise+chapter | — | lwl-简介生成 |
| 546 | universal | cthulhu | chapter-title → chapter | survival | 沐殇专用克苏鲁标题 |

### 元工具 `meta-tool`（1）— 提示词工程、方法论编写；不产出创作资产

| 字数 | 格式 | 题材 | 产出 → 输入 | 装置 | 名称 |
|---|---|---|---|---|---|
| 4488 | universal | 通用 | method → — | — | lwl-世界观生成专家 |

## 链路检查

输出产物 → 有多少条提供：

- `chapter`：28
- `story-structure`：16
- `outline`：13
- `revision`：9
- `premise`：7
- `analysis`：7
- `state-maintenance`：6
- `world-rules`：5
- `book-title`：5
- `character`：5
- `plan`：2
- `book-synopsis`：2
- `volume-outline`：2
- `publication`：2
- `review`：2
- `method`：1
- `chapter-title`：1
- `golden-finger`：1

**链路完整**：所有阶段的输入都有对应产出。

## 剔除

- RceTest_1788353500.md — junk-or-too-short（428 字）
- _定制提示词.md — aggregate-dump
- _广场提示词.md — aggregate-dump
- lwl-文本润色.md — junk-or-too-short（136 字）
- 【风华出品】一键生成章节梗概.md — junk-or-too-short（152 字）
- 【风华出品】短篇文章逻辑检测分析器.md — junk-or-too-short（115 字）
- 【风华出品】私有化流程6.md — junk-or-too-short（183 字）
- 【风华出品】金牌主编改稿(第二步）.md — junk-or-too-short（68 字）
- 新版过朱雀.md — junk-or-too-short（225 字）
- 测试.md — junk-or-too-short（128 字）
- 测试审稿.md — junk-or-too-short（160 字）
- 测试黄金一章.md — junk-or-too-short（611 字）
- 私密内测.md — junk-or-too-short（896 字）