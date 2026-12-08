/**
 * 「谁说了算」的唯一实现。
 *
 * ## 为什么需要这个文件
 *
 * 第一性原理审查发现：同一个事实在四条链路上有四种口径。
 *
 *   链路      世界观                        角色
 *   架构      骨架与完整版都读                只读自由文本
 *   蓝图      只读完整版                      只读 charactersArch 投影
 *   正文      完整版覆盖骨架                  两个来源拼接，**无规则**
 *   审稿      两者并存，只做前缀去重         只读状态 6 字段
 *
 * 结果：
 *   - 正文里「角色卡说四肢健全、设定页说左手已断」，模型自己挑一个
 *   - 写稿时骨架让位、审稿时骨架又参与 → 「按审稿改完，下一章被同一条打回」
 *
 * 根因不是某个判断写错，而是**「谁说了算」的规则散落各处，且只在正文那一处实现**。
 *
 * 所以这里把两类仲裁收成一个地方：
 *
 *   1. 架构 vs 作者配置（世界观、核心大纲）
 *   2. 角色卡 vs 作者自由文本（主角人设、配角与人设补充）
 *
 * 四条链路都调它，规则就只有一份。
 */

/** 作者配置里参与仲裁的字段。 */
export interface AuthoredConfigFactsSource {
  coreOutline?: string | null
  worldSetting?: string | null
  goldenFinger?: string | null
  protagonistProfile?: string | null
  supportingCharacters?: string | null
}

/** 架构产物（可能为空）。 */
export interface ArchitectureFactsSource {
  premise?: string | null
  worldbuilding?: string | null
  /** 结构化角色名单里已有的角色名。用来判断自由文本是否在重复卡里已有人物。 */
  rosterNames?: readonly string[]
}

/**
 * 一条事实，以及它为什么被保留或让位。
 *
 * 返回值带 `reason` 不是为了日志好看——界面上要能回答
 * 「我写的这段为什么没生效」。
 */
export interface AuthoredFact {
  /** 事实正文 */
  text: string
  /** 来源字段，便于提示文案指名道姓 */
  field: keyof AuthoredConfigFactsSource
  /** 为什么留着 / 为什么被换掉 */
  reason: 'author-only' | 'architecture-wins' | 'author-wins'
}

export interface AuthoredConfigFactsResult {
  /** 最终要注入的正文，按固定顺序 */
  facts: string[]
  /** 与 facts 一一对应的来源说明 */
  entries: AuthoredFact[]
  /**
   * 让位记录：作者写了、但因为架构已有更完整的版本而没注入。
   * 界面用它回答「我这段为什么没进去」，不要静默丢弃。
   */
  yielded: AuthoredFact[]
}

const nonEmpty = (value: string | null | undefined): string | null => {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed ? trimmed : null
}

/**
 * 角色自由文本是否「只是把卡里已有的人又说了一遍」。
 *
 * 这一步不做文本相似度判断——那不可靠。只做一件确定的事：
 * 如果这一栏里出现的**所有**人名都已在角色名单里，说明它在重复结构化数据，
 * 让位给卡；否则（出现了卡里没有的人）保留，因为它提供了卡里没有的信息。
 *
 * 为什么用「包含人名」而不是「完全相同」：
 * 自由文本是整段档案，角色卡是 7 个短字段，两者永远不可能整段相同。
 */
const NON_CHARACTER_ENTRY_LABELS = new Set([
  '年龄', '性别', '外貌', '性格', '背景', '经历', '能力', '技能', '功法', '武器', '装备',
  '动机', '目标', '弱点', '弧光', '人物弧光', '关系', '备注', '设定', '简介', '身份',
  '职业', '阵营', '外号', '绰号', 'age', 'gender', 'appearance', 'personality',
  'background', 'abilities', 'motivation', 'arc', 'notes', 'role', 'bio',
])

const PRONOUN_STARTERS = /^(?:他|她|它|其|此人|对方|该角色|主角|两人|众人|he|she|they|it)\b/iu
const EXPLICIT_NAME_FIELD = /^[\t ]*(?:[-*+•]\s*)?(?:姓名|角色(?:名)?|名称|人物|name)\s*[：:]\s*([^\s，,、；;()（）]+(?:\s+[^\s，,、；;()（）]+)*)/iu

function extractCharacterBlocks(text: string): string[] | null {
  const normalized = text.trim()
  if (!normalized) return null

  // 1) Markdown headings: split at the top-most heading level so character subheadings stay inside their section.
  const headingMatches = [...normalized.matchAll(/^[\t ]*(#{1,6})\s+.+$/gm)]
  if (headingMatches.length >= 2) {
    const minLevel = Math.min(...headingMatches.map(match => match[1]!.length))
    const topPattern = new RegExp(`^[\\t ]*#{${minLevel}}\\s+`, 'gm')
    const starts = [...normalized.matchAll(topPattern)].map(match => match.index ?? 0)
    if (starts.length >= 2) {
      return starts
        .map((start, index) => normalized.slice(start, starts[index + 1] ?? normalized.length).trim())
        .filter(Boolean)
    }
  }

  // 2) Blank-line separated paragraphs where >=2 blocks exist.
  const paragraphs = normalized.split(/\r?\n\s*\r?\n+/u).map(block => block.trim()).filter(Boolean)
  if (paragraphs.length >= 2) return paragraphs

  // 3) Single-block multi-line entries (list items or "Name：..." / "Name，..." lines).
  const lines = normalized.split(/\r?\n/u).map(line => line.trim()).filter(Boolean)
  if (lines.length < 2) return null
  const listItems = lines.filter(line => /^(?:[-*+•]|\d+[.)、])\s+/u.test(line))
  if (listItems.length >= 2) return lines
  const subjectLines = lines.filter(line => {
    const explicit = EXPLICIT_NAME_FIELD.exec(line)
    if (explicit) return true
    const labeled = /^([^\s:：,，、\-—]{1,16})\s*[：:,，、\-—]/u.exec(line)
    if (!labeled) return false
    const subject = labeled[1]!.toLowerCase()
    return !NON_CHARACTER_ENTRY_LABELS.has(subject) && !PRONOUN_STARTERS.test(subject)
  })
  if (subjectLines.length >= 2) return subjectLines
  return null
}

function mentionsOnlyKnownNames(text: string, rosterNames: readonly string[]): boolean {
  if (rosterNames.length === 0) return false
  const names = rosterNames.map(name => name.trim()).filter(Boolean)
  if (names.length === 0) return false
  /*
   * 只有「文本里至少提到一个已知角色」才算重复。
   * 一句话都不提人名（比如纯世界观式的人设描述），说明它说的不是卡里那个人，
   * 不该被卡挤掉。
   */
  const mentioned = names.filter(name => text.includes(name))
  if (mentioned.length === 0) return false

  /*
   * 多人条目（如配角栏里写了「柳三娘，...\n陈七，...」或分节写了多个角色）：
   * 只要存在未进入名册的独立角色条目，就不能因为命中了其中 1 人就把整栏丢掉。
   */
  const blocks = extractCharacterBlocks(text)
  if (!blocks) return true
  for (const block of blocks) {
    const explicit = EXPLICIT_NAME_FIELD.exec(block)
    if (explicit) {
      if (!names.some(name => explicit[1]!.includes(name))) return false
      continue
    }
    const firstLine = block.split(/\r?\n/u)[0]?.trim() ?? ''
    const stripped = firstLine.replace(/^#{1,6}\s+|^(?:[-*+•]|\d+[.)、])\s+/u, '').trim()
    const labeled = /^([^\s:：,，、\-—]{1,16})\s*[：:]/u.exec(stripped)
    if (labeled && NON_CHARACTER_ENTRY_LABELS.has(labeled[1]!.toLowerCase())) continue
    if (PRONOUN_STARTERS.test(stripped) && !/^[A-Za-z\u4e00-\u9fff]{1,8}[：:,，]/u.test(stripped)) continue
    if (!names.some(name => block.includes(name))) return false
  }
  return true
}

/**
 * 决定最终注入哪些作者事实。
 *
 * 规则（与界面文案必须一致）：
 *
 *   核心大纲   架构有 premise      → 架构为准，作者那栏让位
 *   世界观     架构有 worldbuilding → 架构为准，作者那栏让位
 *   金手指     架构没有对应列       → 始终保留
 *   主角人设   角色卡里有该角色     → **角色卡为准**，自由文本让位
 *   配角与人设 角色卡里已有名单     → **角色卡为准**，自由文本让位
 *
 * 角色那两条是本轮新增的仲裁。此前两个来源直接拼进同一个 prompt，
 * 模型自己挑一个，结果不可复现。
 */
export function selectAuthoredConfigFacts(
  architecture: ArchitectureFactsSource | null | undefined,
  config: AuthoredConfigFactsSource,
): AuthoredConfigFactsResult {
  const facts: string[] = []
  const entries: AuthoredFact[] = []
  const yielded: AuthoredFact[] = []

  const keep = (field: keyof AuthoredConfigFactsSource, text: string, reason: AuthoredFact['reason']) => {
    facts.push(text)
    entries.push({ text, field, reason })
  }

  const yieldTo = (field: keyof AuthoredConfigFactsSource, text: string, reason: AuthoredFact['reason']) => {
    yielded.push({ text, field, reason })
  }

  // ---- 架构 vs 作者配置 ----
  const coreOutline = nonEmpty(config.coreOutline)
  if (coreOutline) {
    // 架构已有故事前提 → 设定页的核心大纲不再单独注入
    if (nonEmpty(architecture?.premise)) yieldTo('coreOutline', coreOutline, 'architecture-wins')
    else keep('coreOutline', coreOutline, 'author-only')
  }

  const worldSetting = nonEmpty(config.worldSetting)
  if (worldSetting) {
    if (nonEmpty(architecture?.worldbuilding)) yieldTo('worldSetting', worldSetting, 'architecture-wins')
    else keep('worldSetting', worldSetting, 'author-only')
  }

  // 架构里没有对应列，始终保留
  const goldenFinger = nonEmpty(config.goldenFinger)
  if (goldenFinger) keep('goldenFinger', goldenFinger, 'author-only')

  // ---- 角色卡 vs 作者自由文本 ----
  const rosterNames = architecture?.rosterNames ?? []

  const protagonist = nonEmpty(config.protagonistProfile)
  if (protagonist) {
    // 卡里已经有这个人 → 以卡为准。否则自由文本是唯一来源。
    if (mentionsOnlyKnownNames(protagonist, rosterNames)) {
      yieldTo('protagonistProfile', protagonist, 'architecture-wins')
    } else {
      keep('protagonistProfile', protagonist, 'author-only')
    }
  }

  const supporting = nonEmpty(config.supportingCharacters)
  if (supporting) {
    if (mentionsOnlyKnownNames(supporting, rosterNames)) {
      yieldTo('supportingCharacters', supporting, 'architecture-wins')
    } else {
      keep('supportingCharacters', supporting, 'author-only')
    }
  }

  return { facts, entries, yielded }
}

/**
 * 给界面用的一句话：这一栏为什么没生效。
 *
 * 只有真的让位时才返回，否则 null。
 */
export function yieldedReasonText(
  field: keyof AuthoredConfigFactsSource,
  yielded: readonly AuthoredFact[],
  text: (zh: string, en: string) => string,
): string | null {
  const hit = yielded.find(entry => entry.field === field)
  if (!hit) return null
  if (hit.reason === 'architecture-wins') {
    if (field === 'protagonistProfile' || field === 'supportingCharacters') {
      return text(
        '角色名单里已经有这个人（或这些人），正文以角色卡为准；这里写的内容只在角色卡缺人时生效。',
        'The cast already has this character (or these characters). Drafting uses the character cards; what you write here applies only when a card is missing.',
      )
    }
    return text(
      '架构页已有更完整的一份，正文以那份为准；这里写的内容不会注入。',
      'The Architecture page already has a fuller version, which drafting uses; what you write here is not injected.',
    )
  }
  return null
}
