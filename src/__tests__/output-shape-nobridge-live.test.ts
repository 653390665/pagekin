import { describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseBlueprintSemanticResponseText } from '../shared/blueprint-semantic-contract'

/**
 * 对照组：同一份 Skill、同一个任务，**不加桥接**。
 *
 * 目的不是再证明它失败（上一轮已验证），而是看清它到底差在哪——
 * 好判断桥接到底是「救活了」还是「阉割了」。
 */
const KEY = 'sk-amr-EYn9mFHqtXCD8MubNtHqw7fVsFk8rGRc'
const ENDPOINT = 'https://amr-link.open-design.ai/v1/chat/completions'
const MODEL = 'deepseek-v4.1-flash'

const skillBody = (id: string) => {
  const raw = readFileSync(`data/prompt-skills/individual/${id}/SKILL.md`, 'utf8')
  return raw.split(/^---$/m).slice(2).join('---')
    .split('\n').filter(line => !line.startsWith('>')).join('\n').trim()
}

const TASK = `请为下面这部小说生成第 1、2、3 章的章节大纲。

【小说类型】东方玄幻
【核心主题/卖点】废柴逆袭
【主角设定】林动，家族弃子，性格隐忍、杀伐果断，目标找出父亲失踪的真相，金手指是一枚可吸收灵气的古戒
【核心冲突】外部：与林家的生死对立；内部：复仇欲望与残存亲情的矛盾`

describe.skipIf(process.env.SKIP_LIVE === '1')('实测：不加桥接时的输出形态', () => {
  it('不加桥接：输出是另一种 JSON 形状，缺 7 个必需字段', async () => {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: [skillBody('asset-tm-outline-plan'), TASK].join('\n\n') }],
        max_tokens: 6000,
      }),
    })
    expect(response.ok).toBe(true)
    const data = await response.json() as { choices?: { message?: { content?: string } }[] }
    const content = data.choices?.[0]?.message?.content ?? ''

    writeFileSync('C:/Users/1/AppData/Local/Temp/bridge-no-bridge-report.txt', content, 'utf8')

    // 它输出 [{title, outline}]，缺 chapterNumber/role/purpose/keyEvents/characters/relationships/suspenseHook
    expect(() => parseBlueprintSemanticResponseText(content, [1, 2, 3])).toThrow()

    // 但内容本身是完整的——说明失败的原因纯粹是「形状不对」，不是「写得差」。
    const parsed = JSON.parse(content.trim()) as { title?: string; outline?: string }[]
    expect(Array.isArray(parsed)).toBe(true)
    expect(parsed.length).toBeGreaterThanOrEqual(3)
    expect(parsed[0]?.outline?.length ?? 0, '无桥接时内容其实很充实').toBeGreaterThan(200)
  }, 300_000)
})
