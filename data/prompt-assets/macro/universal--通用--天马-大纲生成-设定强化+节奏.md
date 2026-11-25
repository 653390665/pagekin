---
name: "天马-大纲生成-设定强化+节奏"
author: "Tenma"
lifecycle_primary: macro
lifecycle_secondary: []
format: universal
domain: 通用
mechanism: []
styles: []
output_artifact: story-structure
input_artifact: [premise, world-rules, character]
chars: 646
---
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
