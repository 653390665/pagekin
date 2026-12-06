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
/**
 * 桥接有三种，方向各不相同：
 *
 *   （缺省）     系统要 JSON、Skill 给 Markdown → 把模板内容映射进 JSON 字段
 *   convergence  系统要「多候选里选一份」、Skill 给「N 份成品」→ 保留发散、收口成一份
 *   continuity   上游已定过的事，Skill 模板却要求「再定义一遍」→ 允许加料，禁止改写
 *
 * 三者共用同一个入口 `outputShapeBridgeText`，所以放在一张表里按 `kind` 分派，
 * 而不是拆成三套 —— 调用方不该为此多一次分支。
 */
export interface OutputShapeBridge {
  /** 缺省视为 JSON 桥。 */
  kind?: 'json' | 'convergence' | 'continuity'
  /** 该注入点要求的输出形状（给模型看的一句话）。 */
  contract: readonly [string, string]
  /** JSON 桥的字段映射：目标字段 → 它该收 Skill 模板里的哪一块。其余桥为空。 */
  mapping: readonly { field: string; from: readonly [string, string] }[]
  /**
   * 续接桥专属：上游已定、本步**不得改写**的东西。
   * 实测证据：世界观 Skill 与大纲 Skill 各自都要求「定义金手指/力量体系」，
   * 于是同一件事被独立采样两次，答案对不上（白香配方归谁，三个样本三个版本）。
   */
  inherited?: readonly { what: readonly [string, string]; from: readonly [string, string] }[]
  /** 续接桥专属：本步明确禁止自己发明的东西。 */
  forbidden?: readonly [string, string][]
  /** 续接桥专属：本步输出的密度要求（防止把结构大纲写成小说正文）。 */
  density?: readonly [string, string]
  /** 续接桥专属：逐章请求的密度要求（一次只写一章时用这份，覆盖 `density`）。 */
  densityPerChapter?: readonly [string, string]
}

/** 大纲续接规则：首轮整批与逐章续写共用。 */
const PLOT_OUTLINE_CONTINUITY: OutputShapeBridge = {
  kind: 'continuity',
  contract: [
    '本步只写全书的结构拐点，不重写世界观、金手指或力量体系',
    'This step lays out the story’s structural turning points only; it does not redefine the world, the central advantage, or any power system',
  ],
  mapping: [],
  inherited: [
    {
      what: ['世界观规则、稀缺资源、势力结构', 'world rules, scarce resources, and power structures'],
      from: ['已生成的世界观', 'the generated worldbuilding'],
    },
    {
      what: ['金手指的机制与代价', 'the central advantage’s mechanism and cost'],
      from: ['故事前提', 'the story premise'],
    },
    {
      what: ['角色的身份与关系', 'character identities and relationships'],
      from: ['故事前提与角色图谱', 'the story premise and the character graph'],
    },
  ],
  forbidden: [
    [
      '不要在「关键设定」一节里重新定义已有的金手指、力量体系或核心资源。那几项已经定好了，照用即可；需要补充时，只能补「它在剧情里怎么被用到」，不能改它的定义。',
      'Do not redefine the existing central advantage, power system, or core resources in a “key settings” section. They are already fixed — reuse them. If you need to add something, add how the plot uses them, never a new definition.',
    ],
    [
      '不要发明世界观里不存在的核心机制、组织或道具。实测里出现过「听召契」「顺风七号」这类凭空造出来的主线装置，它们在世界观里根本不存在，却撑起了后面好几章。',
      'Do not invent core mechanisms, factions, or artifacts the worldbuilding never established. Inventing a device out of nowhere and letting it carry several chapters is a continuity failure, not a creative flourish.',
    ],
  ],
  density: [
    '本步要的是**结构大纲**：每一章给出「第N章 + 标题 + 这一章发生什么（一段话）」即可。'
      + '**不要写成小说正文**——不要写环境描写、对话台词、心理独白；这些属于正文那一步。'
      + 'Skill 模板里的「场景描述」「危机展现」「结尾钩子」用来决定「这一章发生什么」，不是让你现在就把它们写成散文。',
    'This step produces a **structural outline**: for each chapter, “Chapter N + title + what happens (one paragraph)”. '
      + '**Do not write prose** — no scene description, no dialogue, no interior monologue; those belong to the drafting step. '
      + 'The template’s scene / crisis / hook sections inform *what happens*, not how it is narrated here.',
  ],
  /*
   * 逐章路径：一次只写一章。
   *
   * 与上面的 `density` 唯一的区别是第一句——不是「每一章」，而是「只写这一章」。
   * 逐章请求本身有 `plotOutlineRequestContract` 明确限定，但那份在桥接**后面**；
   * 两条同时说清，模型才不会把「结构大纲」理解成「给这一批每一章都写一段」。
   */
  densityPerChapter: [
    '**本次只写一章**：只写本次要求的那一章——用一个二级标题「## 第N章：标题」，'
      + '标题下写一段非空的正文，说清这一章发生什么。不要写其他章，不要写章节列表或后续概览。'
      + '**不要写成小说正文**——不要写环境描写、对话台词、心理独白；这些属于正文那一步。'
      + 'Skill 模板里的「场景描述」「危机展现」「结尾钩子」用来决定「这一章发生什么」，不是让你现在就把它们写成散文。',
    '**Write exactly one chapter this time** — a single level-two heading “## Chapter N: Title” '
      + 'followed by one non-empty paragraph saying what happens in that chapter. '
      + 'No other chapters, no chapter list, no later overview. '
      + '**Do not write prose** — no scene description, no dialogue, no interior monologue; those belong to the drafting step. '
      + 'The template’s scene / crisis / hook sections inform *what happens*, not how it is narrated here.',
  ],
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
            + '用的是 from / to / relation 三个键（不是 type、不是 name、不是 source / target）。'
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

  /*
   * 世界观这一步：Skill 自带一份「标准世界观输出模板」，要求把力量体系
   * 「极其详细」地填满，还要求「社会结构」「势力」「文化」各成小节。
   *
   * 实测（同一份前提、同一份 Skill，跑一轮）：
   *   前提里主角是「漕运账房之子」，5 条核心事实全被保留；
   *   但 Skill 版把主角改写成了「寿数中间商——低买高卖寿票」，
   *   「账房」全文 0 次出现。同时自行发明了「炼气/筑基/金丹」三境，
   *   而前提里根本没有修炼体系。
   *
   * 这不是 Skill 写坏了，是它的模板要求「填满力量体系」，
   * 而模型只能靠题材套路去补。所以这里不禁止它加料，
   * 只禁止它**改写上游已经定过的事**，并要求新增内容标明来源。
   */
  'generate-world-building': {
    kind: 'continuity',
    contract: [
      '本步在世界观上继续展开，不改写故事前提里已定的主角、金手指与核心冲突',
      'This step expands the world further; it does not rewrite the protagonist, the central advantage, or the core conflict already fixed in the premise',
    ],
    mapping: [],
    inherited: [
      {
        what: ['主角的身份、出身、性格根基', 'the protagonist’s identity, origin, and core disposition'],
        from: ['故事前提', 'the story premise'],
      },
      {
        what: ['金手指的来源、机制、代价', 'the central advantage’s origin, mechanism, and cost'],
        from: ['故事前提', 'the story premise'],
      },
      {
        what: ['核心冲突与终极危机', 'the core conflict and the final crisis'],
        from: ['故事前提', 'the story premise'],
      },
    ],
    forbidden: [
      [
        '不要为了让「力量体系」这一节有内容，就给这个世界发明一套前提里没有的修炼等级（炼气/筑基/金丹、S 级能力、等级 1-100 之类）。前提没写修炼体系，这一节就写「这个世界的规则如何运作」，不是「境界如何划分」。',
        'Do not invent a cultivation ladder the premise never established (Qi Refining / Foundation / Golden Core, S-rank powers, levels 1–100) just to fill a “power system” section. If the premise has no such system, describe how the world actually works instead of how it is ranked.',
      ],
      [
        '不要把主角的职业或出身改写成更好用的版本（例如把「账房之子」换成「资源中间商」）。可以补充细节，但不能替换身份。',
        'Do not replace the protagonist’s occupation or origin with a more convenient version (e.g. turning a clerk’s son into a resource broker). Add detail; do not substitute identity.',
      ],
    ],
    density: [
      '篇幅按世界观复杂度自然来，不必为了「详尽」把每一节都填满。模板里没有素材的小节可以合并或省略，不要用套路内容凑数。',
      'Length should follow the world’s actual complexity. Sections the source material does not support may be merged or dropped rather than padded with genre boilerplate.',
    ],
  },

  /*
   * 情节大纲这一步：Skill 的模板要求「核心设定构建」（再定义一遍金手指、力量体系、
   * 重要道具），而它拿到的输入里已经有 premise 和 worldbuilding。
   *
   * 实测最严重的两件事：
   *
   * 1. 重复定义。同一份输入跑三次，「白香配方归谁」出现三个版本
   *    （世界观说「卫昭持有」、大纲说「沈青梧自制、卫昭不知道」）；
   *    有一次大纲还凭空发明了「听召契」这个核心机制，世界观里完全不存在。
   * 2. 形状坍塌。这份 Skill 是「章纲模板」（要求写「场景描述」「危机展现」
   *    「结尾钩子」），绑在全書大纲这一步，模型会写成小说正文：
   *    40 章的结构大纲被写成 5 章 9.3k 字的散文，8000 token 下缺 36 章，
   *    整批校验不通过、不保存。
   */
  'generate-plot-architecture': PLOT_OUTLINE_CONTINUITY,

  /*
   * 逐章续写用的是另一套 purpose：`plot-outline:chapter:<n>:normal|compact`
   * （见 `plotOutlinePurpose`）。
   *
   * 这是**生产主路径**：架构页点了「生成情节大纲」之后，真正逐章发请求时
   * 用的就是它，而不是 `generate-plot-architecture`。
   *
   * 原来桥接表里没有这个 key，而查表是精确匹配 —— 于是「不要写成小说正文」
   * 「不要发明世界观里不存在的机制」这两条在最常用的那条路径上根本没注入，
   * 界面却一直显示「已绑定」。这是典型的「看起来修了、实际没修」。
   *
   * 与上面共用同一份定义：两步的续接要求是同一件事，抄两份必然会走岔。
   */
  'plot-outline:chapter': PLOT_OUTLINE_CONTINUITY,
}


/**
 * 按 purpose 查桥接，支持**前缀回退**。
 *
 * 为什么必须回退：同一段步骤在真实生产里会发出多种 purpose。
 * 以「情节大纲」为例——
 *
 *   首轮整批：generate-plot-architecture
 *   分批：    generate-plot-architecture-batch
 *   续接：    generate-plot-architecture-resume
 *   逐章：    plot-outline:chapter:1:normal    ← 生产主路径
 *
 * 而桥接表里只会写一个 key。原来是精确查表，于是 `plot-outline:chapter:1:normal`
 * 谁都匹配不上，返回空串——上一轮加的「不要写成小说正文」「不要发明世界观里
 * 不存在的机制」在**生产逐章路径上根本没注入**，界面却一直显示「已绑定」。
 *
 * 回退规则沿用注入侧同一套（`writingSkillPurposeMatches` 的方向）：
 * purpose 以 key 开头（key 后跟 `-` 或 `:`）即算同一步。
 * 这样新增一个 `xxx-batch` 后缀的 purpose 时，不需要回来补表。
 */
function bridgeFor(purpose: string): OutputShapeBridge | undefined {
  const exact = OUTPUT_SHAPE_BRIDGES[purpose]
  if (exact) return exact
  // 取最长的前缀匹配：`plot-outline:chapter` 比 `plot-outline` 更具体。
  let best: { key: string; bridge: OutputShapeBridge } | undefined
  for (const [key, bridge] of Object.entries(OUTPUT_SHAPE_BRIDGES)) {
    if (!(purpose.startsWith(`${key}-`) || purpose.startsWith(`${key}:`))) continue
    if (!best || key.length > best.key.length) best = { key, bridge }
  }
  return best?.bridge
}

/**
 * 生成给模型看的桥接说明。
 *
 * 放在 Skill 内容**之后**：先让模型读完方法论，再告诉它输出怎么收口。
 * 反过来（先说 JSON 再给一套 Markdown 模板）模型会更倾向后者——它离得更近。
 */
export function outputShapeBridgeText(point: string, writingLanguage: WritingLanguage): string {
  const bridge = bridgeFor(point)
  if (!bridge) return ''
  const zh = writingLanguage !== 'en-US'
  if (bridge.kind === 'continuity') return continuityBridgeText(bridge, zh, point)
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

/**
 * 续接桥：上游已经定过的事，这一步只能沿用，不能重定义。
 *
 * 为什么需要这一种（和 JSON 桥、收敛桥都不同）：
 *
 * 世界观 Skill 的模板要求「力量体系必须极其详细」，大纲 Skill 的模板要求
 * 「核心设定构建：金手指（名称、获取方式、功能、成长机制）」。
 * **两份模板都要求把金手指和力量体系再定义一遍**，而它们各自的输入里
 * 已经有前提和世界观了。两次独立采样，答案自然对不上。
 *
 * 实测（三步全跑通，3 个样本）：
 *   「白香配方归谁」——世界观说「卫昭持有」，大纲说「沈青梧自制、卫昭不知道」，
 *   同一份大纲的后文又让卫昭交出配方。三个版本，没有两个对得上。
 *   样本 1 里大纲还发明了「听召契」，世界观中根本不存在，却撑起 3 章主线。
 *
 * 所以这里不禁止 Skill 的方法，只划三条线：
 *   1. 这些事以上游为准，不要重定义
 *   2. 这些事不许凭空发明
 *   3. 输出密度（防止把结构大纲写成小说正文）
 */
function continuityBridgeText(bridge: OutputShapeBridge, zh: boolean, purpose: string): string {
  const inherited = (bridge.inherited ?? [])
    .map(item => `- ${zh ? item.what[0] : item.what[1]}　→　以${zh ? item.from[0] : item.from[1]}为准`)
    .join('\n')
  const forbidden = (bridge.forbidden ?? [])
    .map(item => `- ${zh ? item[0] : item[1]}`)
    .join('\n')
  /*
   * 输出密度要按**这一次请求写几章**区分。
   *
   * 同一份桥接被两条路径共用：
   *   首轮整批  generate-plot-architecture  → 一次要写多章
   *   逐章续写  plot-outline:chapter:<n>:…  → 一次只写一章
   *
   * 原来只有一份「每一章给出…」的文案。逐章路径上它靠后面的
   * `plotOutlineRequestContract`（「本次只写第 N 章」）压住才没出事
   * ——实测两轮都没写出多章。但这属于「靠别的文案兜底」，
   * 措辞一变就会露出来。
   *
   * 所以这里按 purpose 分派：逐章路径明确说「只写这一章」。
   * 判定用 `plot-outline:chapter` 前缀——与注入侧同一套规则。
   */
  const perChapter = purpose.startsWith('plot-outline:chapter')
  const densitySource = perChapter ? bridge.densityPerChapter : bridge.density
  const density = densitySource ? (zh ? densitySource[0] : densitySource[1]) : ''

  return zh
    ? [
      '【续接规则（优先级高于上面任何模板）】',
      '上面这份 Skill 自带一套输出模板，其中有些小节要求你「再定义一遍」金手指、力量体系或关键资源。',
      '**那些东西在本步之前就已经定好了。** 请把模板当作「该写哪些方面」的清单，而不是「重新发明这些东西」的许可。',
      '',
      '以下几件事以上游为准，不要重写、不要换一个说法重定义：',
      inherited,
      '',
      '以下做法会破坏连贯性，不要做：',
      forbidden,
      '',
      ...(density ? ['【输出密度】', density, ''] : []),
      '判断标准很简单：如果你写的东西和上游给出的不一致，以上游为准；如果你需要补充上游没写的，可以补，但要和上游自洽。',
    ].join('\n')
    : [
      '[Continuity rules — overrides any template above]',
      'The skill above ships its own output template, and some of its sections ask you to define the central advantage, the power system, or key resources again.',
      '**Those were already fixed before this step.** Treat the template as a checklist of aspects to cover, not as permission to reinvent them.',
      '',
      'These are settled upstream — do not rewrite or restate them as a new definition:',
      inherited,
      '',
      'These will break continuity — do not do them:',
      forbidden,
      '',
      ...(density ? ['[Output density]', density, ''] : []),
      'The rule is simple: when what you write disagrees with upstream, upstream wins. You may add what upstream left open, but it must stay consistent with it.',
    ].join('\n')
}
