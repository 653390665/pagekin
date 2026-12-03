---
name: asset-tm-outline-arch
display_name: 天马-大纲生成-基础版
description: Tenma · macro／story-structure（只在指定注入点生效）
version: 1.0.0
language: zh-CN
stage: planning
kind: guidance
source_asset: "天马-大纲生成-基础版"
source_bytes: 664
format: universal
author: "天马"
line: "(散件)"
line_label: "散件（不属于任何产品线）"
skill_note: "请为我创作一个{类型}小说的大纲，主题是{主题}，主角是{主角设定}。"
series: "天马-大纲生成-基础版"
updated: "2026-01-18T14:51:14.000Z"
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

请为我创作一个{类型}小说的大纲，主题是{主题}，主角是{主角设定}。要求包含：
1. 故事背景设定
2. 主要人物介绍
3. 核心冲突
4. 章节大纲（至少10章）
5. 结局走向

【固定输出格式】

请严格按照以下格式输出：

例: 
[
  {
    "title": "第一章 初入江湖",
    "outline": "少年李明怀着对武侠世界的憧憬，踏出了家门..."
  },
  {
    "title": "第二章 奇遇高人",
    "outline": "李明在路上遇到了一位神秘的老者..."
  }
]
## 续写提示
{为后续情节发展提供的建议}

---
请确保输出严格遵循上述格式，不要遗漏任何部分。
