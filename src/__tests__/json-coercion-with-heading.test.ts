import { describe, expect, it } from 'vitest'

import { coerceJsonArtifactToMarkdown } from '../shared/json-artifact-coercion'

/**
 * 守「落盘前的 JSON 转写真的会触发」。
 *
 * ## 现场
 *
 * `writeArchToDb` 收到的 content **已经带标题前缀**：
 *
 *   `# 世界观\n\n${result}\n`
 *   `# 故事前提\n\n${result}\n`
 *
 * 而 `coerceJsonArtifactToMarkdown` 只认「trim 之后以 `[` 开头」的整段文本
 * （刻意不做模糊匹配——正文里夹 JSON 片段是另一种问题）。
 *
 * 于是转写从来没触发过：四份要求 JSON 的 Skill，产物仍原样存进
 * `worldbuilding` / `premise`，前面多一行标题，再被当世界观注入正文。
 *
 * 原来的测试全部直接调 `coerceJsonArtifactToMarkdown(裸JSON)`，
 * 没有一条测「带标题前缀」的真实形态——所以它们全绿而功能没生效。
 *
 * ## 这里测什么
 *
 * `writeArchToDb` 里的拆分逻辑：
 *   1. 第一行是一级标题 → 拆成 heading + body
 *   2. body 是 JSON 数组 → 转写
 *   3. 拼回 `heading\n\n转写结果`
 *   4. body 不是 JSON → 拼回去与原文一字不差
 *
 * 因为那段逻辑内联在函数里，这里用等价实现复刻并断言行为，
 * 同时用真实函数保证「转写本身是对的」。
 */

/** 与 writeArchToDb 里那段拆分逻辑等价。 */
function coerceWithHeading(content: string, language: 'zh-CN' | 'en-US'): string {
  const headingMatch = /^(#\s+[^\n]+)\n+([\s\S]*)$/.exec(content)
  const heading = headingMatch ? headingMatch[1] : ''
  const body = headingMatch ? headingMatch[2] : content
  const coercedBody = coerceJsonArtifactToMarkdown(body, language)
  // 没有标题时：正文就是全部，转写结果直接用
  if (!heading) return coercedBody
  return coercedBody !== body ? `${heading}\n\n${coercedBody}` : content
}

const JSON_ARRAY = JSON.stringify([
  {
    name: '灵气复苏',
    description: '现代都市灵气回归',
    geography: '东亚大陆',
    history: '三十年前开始',
    culture: '宗门与官方共存',
    magic_system: '炼气九层',
  },
])

describe('带标题前缀的内容，JSON 也要被转写', () => {
  it('`# 世界观\\n\\n[JSON]` → 标题保留、正文变成可读 Markdown', () => {
    const input = `# 世界观\n\n${JSON_ARRAY}\n`
    const output = coerceWithHeading(input, 'zh-CN')

    // 标题还在
    expect(output.startsWith('# 世界观')).toBe(true)
    // JSON 没了
    expect(output).not.toContain('"name"')
    expect(output).not.toContain('"magic_system"')
    // 内容变成了可读条目
    expect(output).toContain('灵气复苏')
    expect(output).toContain('特殊体系')
  })

  it('`# 故事前提\\n\\n[JSON]` 同理', () => {
    const input = `# 故事前提\n\n${JSON_ARRAY}\n`
    const output = coerceWithHeading(input, 'zh-CN')
    expect(output.startsWith('# 故事前提')).toBe(true)
    expect(output).not.toContain('"name"')
    expect(output).toContain('灵气复苏')
  })

  it('普通可见文本不被改动（一字不差）', () => {
    const input = '# 世界观\n\n这是一个灵气复苏的现代都市，宗门隐于市井。\n'
    expect(coerceWithHeading(input, 'zh-CN')).toBe(input)
  })

  it('没有标题前缀的裸 JSON 仍然能转（旧行为不变）', () => {
    const output = coerceWithHeading(JSON_ARRAY, 'zh-CN')
    expect(output).toContain('灵气复苏')
    expect(output).not.toContain('"name"')
  })

  it('正文里夹了 JSON 片段（不是整段）不处理', () => {
    const input = '# 世界观\n\n设定如下：[{"name":"x"}]\n请参考。\n'
    // 只处理「整个响应就是 JSON」，不做模糊匹配
    expect(coerceWithHeading(input, 'zh-CN')).toBe(input)
  })
})
