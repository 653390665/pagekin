/**
 * 把「Skill 强制输出的 JSON」在落盘前转成可读文本。
 *
 * 为什么需要这一步：
 *
 * 有四份 Skill 在自己的正文里强制要求 JSON 输出：
 *   lwl-事件生成    [{"name","event_type","description","content",
 *                     "related_characters","key_events","locations":[]}]
 *   lwl-世界观生成  [{"name","description","geography","history",
 *                     "culture","magic_system"}]
 *   天马·三幕式     [{"title","outline"}]
 *   天马·设定强化   [{"title","outline"}]
 *
 * 而它们绑的注入点（generate-plot-architecture / generate-world-building
 * / plot-outline:chapter）要的是**可见文本**。产物会原样存进
 * project_core.synopsis / worldbuilding（都是 TEXT 列），
 * 然后作为"世界观"或"情节大纲"注入正文 prompt——模型最后看到的是一坨 JSON。
 *
 * 为什么不在注入层做桥接：现有 `output-shape-bridge` 的方向是
 * 「Skill 出 Markdown → 收口成 JSON」，而这里是反的。
 * 硬塞进那个机制会让它同时承担两个相反方向，难维护。
 *
 * 为什么不改 Skill 正文：那是付费作者的原文，只借它的工程模式，不重写。
 *
 * 所以选第三种：**产物落地时转写**。JSON 里已经有完整信息，
 * 只是表现形式不适合当正文材料；转成 Markdown 后信息一点不丢。
 */

/** 字段名 → 中文/英文标题。没列到的字段原样用键名。 */
const FIELD_LABELS: Readonly<Record<string, readonly [string, string]>> = {
  name: ['名称', 'Name'],
  title: ['标题', 'Title'],
  description: ['简介', 'Description'],
  event_type: ['类型', 'Type'],
  content: ['内容', 'Content'],
  related_characters: ['相关角色', 'Related characters'],
  key_events: ['关键事件', 'Key events'],
  locations: ['地点', 'Locations'],
  geography: ['地理', 'Geography'],
  history: ['历史', 'History'],
  culture: ['文化', 'Culture'],
  magic_system: ['特殊体系', 'Special system'],
  outline: ['大纲', 'Outline'],
}

/** 判断一段文本是否「就是一个 JSON 对象数组」。 */
export function parseJsonObjectArray(text: string): Record<string, unknown>[] | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null
  if (!parsed.every(item => item && typeof item === 'object' && !Array.isArray(item))) return null
  return parsed as Record<string, unknown>[]
}

function renderValue(value: unknown, writingLanguage: 'zh-CN' | 'en-US'): string {
  const en = writingLanguage === 'en-US'
  if (Array.isArray(value)) return value.map(v => String(v)).join(en ? ', ' : '、')
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/**
 * 把对象数组转成 Markdown。
 *
 * 第一个「标题型」字段（name / title）作为条目标题，
 * 其余字段各占一行「标签：值」。数组型字段用顿号连起来。
 */
export function jsonArrayToMarkdown(
  items: readonly Record<string, unknown>[],
  writingLanguage: 'zh-CN' | 'en-US',
): string {
  const en = writingLanguage === 'en-US'
  const blocks = items.map(item => {
    const titleKey = ['name', 'title'].find(k => typeof item[k] === 'string' && String(item[k]).trim())
    const title = titleKey ? String(item[titleKey]).trim() : ''
    const lines: string[] = []
    if (title) lines.push(`## ${title}`)
    for (const [key, value] of Object.entries(item)) {
      if (key === titleKey) continue
      const rendered = renderValue(value, writingLanguage)
      if (!rendered.trim()) continue
      const label = FIELD_LABELS[key]
      const name = label ? (en ? label[1] : label[0]) : key
      lines.push(`- ${name}：${rendered}`)
    }
    return lines.join('\n')
  })
  return blocks.filter(Boolean).join('\n\n')
}

/**
 * 落盘前的收口：是 JSON 数组就转成 Markdown，否则原样返回。
 *
 * 只处理「整个响应就是 JSON 数组」这一种形态——
 * 如果模型在一堆散文里夹了个 JSON 片段，那属于另一种问题，
 * 不该在这里做模糊匹配。
 */
export function coerceJsonArtifactToMarkdown(
  content: string,
  writingLanguage: 'zh-CN' | 'en-US',
): string {
  const items = parseJsonObjectArray(content)
  if (!items) return content
  const markdown = jsonArrayToMarkdown(items, writingLanguage)
  return markdown || content
}
