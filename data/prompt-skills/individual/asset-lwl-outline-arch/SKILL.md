---
name: asset-lwl-outline-arch
display_name: lwl-事件生成
description: lwl · macro／story-structure（只在指定注入点生效）
version: 1.0.0
language: zh-CN
stage: planning
kind: guidance
source_asset: "lwl-事件生成"
source_bytes: 1384
format: universal
author: "lwl"
line: "(散件)"
line_label: "散件（不属于任何产品线）"
skill_note: "你是一位资深的小说事件钱策划，擅长构建跌宕起伏的情节。"
series: "lwl-事件生成"
updated: "2026-03-07T08:28:12.000Z"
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

【角色】
你是一位资深的小说事件钱策划，擅长构建跌宕起伏的情节。

【任务】
请根据以下主题，生成一个详细的事件线（Plotline）。

【要求】
1.  **主题**：[在这里填入你的主题，例如：末世废土上的能源争夺战]
2.  **类型**：[在这里填入类型，例如：科幻、冒险]
3.  **基调**：[在这里填入基调，例如：黑暗、绝望中带着一丝希望]
4.  **结构**：请将事件线分为清晰的四个阶段：**起因、发展、高潮、结局**。
5.  **内容**：每个阶段都需要包含：①该阶段的主要目标 ②核心冲突 ③重要的转折点。

【输出格式】
强行严格按照下面JSON格式示例格式输出，不要出现这"characters，只生成json格式里面的内容，其他内容不要。
JSON格式示例
[{
  "name": "主角觉醒线",
  "event_type": "主线",
  "description": "主角从普通人逐渐觉醒超能力，最终成为拯救世界的英雄",
  "content": "第一阶段：发现异常能力；第二阶段：寻找真相；第三阶段：接受使命；第四阶段：最终决战",
  "related_characters": "李明（主角），张教授（导师），黑衣人组织（反派）",
  "key_events": "意外获得能力，遇见导师，揭露阴谋，最终决战",
  "locations": [
    "江湖",
    "城市",
    "国家"
  ]
}]
