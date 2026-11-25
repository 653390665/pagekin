---
name: "lwl-生成角色"
author: "lwl"
lifecycle_primary: setting
lifecycle_secondary: []
format: universal
domain: 通用
mechanism: []
styles: []
output_artifact: character
input_artifact: [premise, world-rules]
chars: 513
---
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
