---
name: asset-tm-outline-arch-2b0dec
display_name: 天马-大纲生成-设定强化+节奏
description: Tenma · macro／story-structure（只在指定注入点生效）
version: 1.0.0
language: zh-CN
stage: planning
kind: guidance
source_asset: "天马-大纲生成-设定强化+节奏"
source_bytes: 1413
format: universal
author: "天马"
line: "(散件)"
line_label: "散件（不属于任何产品线）"
skill_note: "强化世界规则和节奏控制（慢热/快节奏段落分配），适合科幻、玄幻或设定复杂的故事，让 AI 不乱建规则或节奏跑偏。"
series: "天马-大纲生成-设定强化+节奏"
updated: "2026-03-29T12:27:38.000Z"
applies_to: [generate-plot-architecture, plot-outline:chapter]
---
> **来源与优先级**
> 以下内容来自一份独立购买的提示词包，原作者与 Pagekin 无关。
> 其中的【角色】【背景】【任务】【输出要求】描述的是**原作者的一次完整对话**，换一个项目就要重写。
> 本项目已确认的事实、人物、情节与写作语言，以及 Pagekin 的输出合同，**始终高于下面任何一段**。
> 文中若出现具体字数、章节标题格式、Markdown 禁令，一律以本次任务的合同为准。

> **只在特定注入点生效**
> 声明了 `applies_to`，只在 `generate-plot-architecture`（情节大纲（含 -batch / -resume 后缀））、`plot-outline:chapter`（情节大纲续写（plot-outline:chapter:<n>:normal|compact）） 注入。
> 该阶段的其他注入点会跳过它，并在日志里说明「按声明跳过」——不是没绑，是有意不用。

你是擅长构建复杂世界观的小说大纲专家。请为我写一个{类型}小说大纲，主题：{主题}，主角：{主角设定}。输出要求按顺序包含：

1. 故事背景设定（列出：时代、地理、关键规则/魔法/科技、社会结构，每项一句话）
2. 主要人物介绍（主角与核心配角，各写 1 段，含背景、目标、秘密）
3. 世界规则清单（列出 3 条必知规则或限制，简短说明其剧情后果）
4. 章节大纲（至少 10 章）**章节大纲必须以 JSON 数组输出**，每项仅包含 "title" 与 "content","outline"。每章 content 要求：
   - 60–200 字；
   - 指出“节奏标签”（慢热/推进/高潮/反转）并写明本章节奏目的；
   - 若为第3的倍数章，在 outline末尾追加“悬念：一句话”；
   - 整体节奏需遵循三段（起、承、转/高潮）分布。
5. 结局走向（写明主世界规则如何在结局被利用或颠覆）
6. 续写提示（给出 6 条能延展成单章或支线的情节点）
范例 JSON 输出结构（必须严格一致）：
[
  {
    "title": "第一章 破晓前夕",
    "outline": "节奏：慢热。介绍世界与主角日常，并埋下第一条规则伏笔。本章目标：建立基调与冲突种子。"
  }
]
------

请严格遵守格式，JSON 数组部分仅允许 title 与 content,outline 3个键，且每三章必须有悬念
