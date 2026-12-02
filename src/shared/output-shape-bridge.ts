import type { WritingLanguage } from './writing-language'

/**
 * 当一份 Skill 自带一套输出模板、而当前注入点要求另一种输出形状时，
 * 在 Skill 内容后面补一段「怎么把两者接上」的说明。
 *
 * ## 为什么需要这个
 *
 * 章纲/细纲类提示词的正文末尾写着「严格遵循【标准输出结构】」，
 * 接着给一份 Markdown 模板（`一、场景清单 / 二、剧情点拆解 / 六、结尾钩子`）。
 * 而 `chapter-blueprint-directory` 这一步要求的是
 * `{"blueprints":[{chapterNumber,title,role,purpose,keyEvents,characters,relationships,suspenseHook}]}`
 * （`parseBlueprintJsonText` 只接受以 `{` 或 `[` 开头的纯 JSON，不搜索正文）。
 *
 * 模型照着 Skill 的模板写 → 解析必然失败。但 Skill 里真正有价值的是
 * **方法论**（爽点密度、节奏、铁律），那部分和输出格式是解耦的。
 *
 * 所以不删作者的原话（那是改动授权提示词），而是补一句：
 * 「方法论照用，输出按 JSON，这些字段分别装什么」。
 *
 * ## 为什么按注入点而不是按 Skill 硬编码
 *
 * 同一份 Skill 可能被绑在不同注入点上，各点的合同不同。把映射写在这里，
 * 界面和注入两边都能读，不必在 SKILL.md 里塞一份只对某一步有效的说明。
 */
export interface OutputShapeBridge {
  /** 该注入点要求的输出形状（给模型看的一句话）。 */
  contract: readonly [string, string]
  /** 字段映射：目标字段 → 它该收 Skill 模板里的哪一块。 */
  mapping: readonly { field: string; from: readonly [string, string] }[]
}

/**
 * 只处理「系统要 JSON、Skill 给 Markdown」这一类。
 *
 * 角色卡那 4 份**有意不在此表**：它们要求 11 栏档案，而这一步只收 7 个字段，
 * 哪些合并、哪些丢弃是内容判断，机械映射会把档案压坏。
 * 那几条继续标 advisory，用法写清「把长档案放『设定 → 主角』」。
 */
export const OUTPUT_SHAPE_BRIDGES: Readonly<Record<string, OutputShapeBridge>> = {
  'chapter-blueprint-directory': {
    contract: [
      '本步必须输出纯 JSON：{"blueprints":[{chapterNumber,title,role,purpose,keyEvents,characters,relationships,suspenseHook}]}',
      'This step must output pure JSON only: {"blueprints":[{chapterNumber,title,role,purpose,keyEvents,characters,relationships,suspenseHook}]}',
    ],
    mapping: [
      {
        field: 'keyEvents',
        from: [
          '把上面模板里的「场景清单」「剧情点拆解」「爽点/情绪设计」合并写成一段连贯的事件摘要',
          'Merge the scene list, plot-point breakdown, and pay-off design from the template above into one coherent event summary',
        ],
      },
      {
        field: 'purpose',
        from: [
          '这一章在整体结构里的作用（对应模板里的「任务确认」或「本章定位」）',
          'This chapter’s role in the overall structure (the template’s task/positioning section)',
        ],
      },
      {
        field: 'suspenseHook',
        from: [
          '模板里的「结尾钩子设计」',
          'The template’s ending-hook section',
        ],
      },
      {
        field: 'characters',
        from: [
          '本章登场的角色全名。**必须是字符串数组**，如 ["林动","林峰"]，不能是对象数组或逗号分隔的字符串',
          'Full names of everyone appearing this chapter. **Must be a string array**, e.g. ["Lin Dong","Lin Feng"] — not an array of objects, not a comma-separated string',
        ],
      },
      {
        field: 'title',
        from: [
          '本章标题。模板若只写「第N章」而无具体标题，按本章内容起一个不超过 12 字的短标题',
          'Chapter title. If the template only says "Chapter N", invent a short title (≤ 12 characters) from the content',
        ],
      },
      {
        field: 'role',
        from: [
          '本章的结构标签，如「开局 / 铺垫 / 升级 / 转折 / 收束」',
          'A short structural label, e.g. opening / setup / escalation / turn / resolution',
        ],
      },
      {
        field: 'relationships',
        from: [
          '本章确立或变化的人物关系。**必须是数组**，每个元素是 {"from":"角色A的全名","to":"角色B的全名","relation":"关系描述"}；'
            + '用的是 from / to / relation 三个键（不是 type、不是 name、不是 source/target）。'
            + '**from 和 to 必须一字不差地是 characters 数组里已有的名字**，不能出现 characters 之外的人，也不能自己指向自己。'
            + '本章没有关系变化时，输出空数组 []——必须是数组，不能是对象、不能省略',
          'Relationships established or changed this chapter. **Must be an array** of '
            + '{"from":"character A full name","to":"character B full name","relation":"description"} '
            + '(keys: from / to / relation, not type / name / source / target). '
            + '**Both from and to must exactly match names listed in `characters`** — never a person outside that array, never self-referencing. '
            + 'When nothing changed this chapter, output an empty array [] — it must be an array, never an object, never omitted',
        ],
      },
    ],
  },
}

/**
 * 生成给模型看的桥接说明。
 *
 * 放在 Skill 内容**之后**：先让模型读完方法论，再告诉它输出怎么收口。
 * 反过来（先说 JSON 再给一套 Markdown 模板）模型会更倾向后者——它离得更近。
 */
export function outputShapeBridgeText(point: string, writingLanguage: WritingLanguage): string {
  const bridge = OUTPUT_SHAPE_BRIDGES[point]
  if (!bridge) return ''
  const zh = writingLanguage !== 'en-US'
  const mapping = bridge.mapping
    .map(item => `- ${item.field}：${zh ? item.from[0] : item.from[1]}`)
    .join('\n')

  return zh
    ? [
      '【输出形状（优先级高于上面任何模板）】',
      '上面这份 Skill 自带一套输出模板。它的**创作方法、节奏、爽点设计照常执行**，',
      '但**最终只输出下面这个 JSON**，不要输出模板里的 Markdown 标题与分节。',
      '',
      '严格按这个形状输出（字段名照抄，一个都不能少、也不能多）：',
      '```json',
      '{"blueprints":[{"chapterNumber":1,"title":"不超过12字的标题","role":"开局|铺垫|升级|转折|收束",'
        + '"purpose":"这一章在整体结构里的作用","keyEvents":"事件摘要",'
        + '"characters":["角色全名","另一个角色"],'
        + '"relationships":[{"from":"角色A","to":"角色B","relation":"关系描述"}],'
        + '"suspenseHook":"结尾悬念"}]}',
      '```',
      '',
      '字段对应关系：',
      mapping,
      '',
      '类型要求（写错会直接解析失败）：',
      '- `characters` 是**字符串数组**；本章没有登场角色时也不能为空数组之外的值',
      '- `relationships` 是**对象数组**，每个对象恰好三个键 `from` / `to` / `relation`；没有关系时输出 `[]`',
      '- **`relationships` 里出现的每个名字，都必须先出现在同一章的 `characters` 数组里**',
      '- 所有字符串字段都是**字符串**，不是对象、不是数组',
      '- 不要在 JSON 外再包 Markdown 代码块，不要加注释，不要输出任何解释文字',
      '',
      '若上面模板没有足够信息填某字段，按本章内容合理补全；不要留空、不要写占位符。',
    ].join('\n')
    : [
      '[Output shape — overrides any template above]',
      'The skill above ships its own output template. Follow its **craft, pacing, and pay-off design**,',
      'but **output only the JSON below**. Do not emit the template’s Markdown headings or sections.',
      '',
      'Emit exactly this shape (copy the field names; none missing, none extra):',
      '```json',
      '{"blueprints":[{"chapterNumber":1,"title":"short title","role":"opening|setup|escalation|turn|resolution",'
        + '"purpose":"this chapter’s role in the whole story","keyEvents":"event summary",'
        + '"characters":["Full Name","Another Name"],'
        + '"relationships":[{"from":"A","to":"B","relation":"description"}],'
        + '"suspenseHook":"ending hook"}]}',
      '```',
      '',
      'Field mapping:',
      mapping,
      '',
      'Type rules (violating these fails parsing outright):',
      '- `characters` is a **string array**',
      '- `relationships` is an **array of objects**, each with exactly `from` / `to` / `relation`; use `[]` when none',
      '- every string field is a **string**, never an object or array',
      '- do not wrap the JSON in a Markdown fence, add comments, or write any explanation',
      '',
      'If the template lacks information for a field, fill it reasonably from the chapter content. Never leave blanks or placeholders.',
    ].join('\n')
}
