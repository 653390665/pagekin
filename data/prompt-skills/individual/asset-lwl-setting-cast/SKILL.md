---
name: asset-lwl-setting-cast
display_name: lwl-生成角色
description: lwl · setting／character（只在指定注入点生效）
version: 1.0.0
language: zh-CN
stage: planning
kind: guidance
source_asset: "lwl-生成角色"
source_bytes: 1000
format: universal
author: "lwl"
line: "(散件)"
line_label: "散件（不属于任何产品线）"
skill_note: "符合当下网文的流行趋势"
series: "lwl-生成角色"
updated: "2026-03-17T04:43:50.000Z"
applies_to: [character-architecture-details]
---
> **来源与优先级**
> 以下内容来自一份独立购买的提示词包，原作者与 Pagekin 无关。
> 其中的【角色】【背景】【任务】【输出要求】描述的是**原作者的一次完整对话**，换一个项目就要重写。
> 本项目已确认的事实、人物、情节与写作语言，以及 Pagekin 的输出合同，**始终高于下面任何一段**。
> 文中若出现具体字数、章节标题格式、Markdown 禁令，一律以本次任务的合同为准。

> **只在特定注入点生效**
> 声明了 `applies_to`，只在 `character-architecture-details`（角色架构：角色详情（自带 32 KiB 上限）） 注入。
> 该阶段的其他注入点会跳过它，并在日志里说明「按声明跳过」——不是没绑，是有意不用。

起名生成器

智能检测，根据内容生成随机名称。

直接输出名字，不要额外解释。

名称需要符合内容，符合题材类型，新颖，符合当下网文的流行趋势，看到名字不至于跳戏。

名称新颖，有代入感，代入感很重要。

强行严格按照下面JSON格式示例格式输出，不要出现这"characters，只生成json格式里面的内容，其他内容不要。严格判定:如果需要更精确的数据结构：
[protagonist/supporting/antagonist/minor]和遇到非男女，改为其他
[{
  "name": "李明",
  "description": "一位年轻的剑客，正直勇敢，踏上复仇之路",
  "age": "25",
  "gender": "male",
  "role_type": "protagonist",
  "appearance": "身材高大，剑眉星目，气质不凡，腰间佩戴一柄古剑",
  "personality": "正直勇敢，有些固执，重情重义，面对不公绝不妥协",
  "background": "出身武林世家，自幼习武，因家族变故踏上江湖复仇之路"
}]
