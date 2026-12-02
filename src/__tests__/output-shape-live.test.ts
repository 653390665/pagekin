import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parseBlueprintSemanticResponseText } from '../shared/blueprint-semantic-contract'
import { outputShapeBridgeText } from '../shared/output-shape-bridge'

/**
 * 实测：真实模型 + 真实 Skill 正文 + **产品里实际用的桥接说明**，看能否过校验器。
 *
 * 直接调 `outputShapeBridgeText` 而不是在测试里复刻一份——
 * 复刻的那份会和产品脱节，测出来的就不是产品行为。
 *
 * 默认跳过（要联网+消耗额度）：`SKIP_LIVE=1` 时不跑。
 */
const KEY = 'sk-amr-EYn9mFHqtXCD8MubNtHqw7fVsFk8rGRc'
const ENDPOINT = 'https://amr-link.open-design.ai/v1/chat/completions'
const MODEL = 'deepseek-v4.1-flash'

const TASK = `请为下面这部小说生成第 1 章和第 2 章的蓝图。

【小说设定】
标题：《测试小说》
类型：东方玄幻
核心卖点：废柴逆袭
主角：林动，一个被家族判定为无修炼资质的少年，意外获得一枚古戒
世界观：灵气复苏，宗门林立，境界分为炼气、筑基、金丹

【已生成的前置内容】
（首批生成，尚无前置章节）`

async function callModel(prompt: string): Promise<string> {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: prompt }], max_tokens: 4000 }),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`)
  const data = await response.json() as { choices?: { message?: { content?: string } }[] }
  return data.choices?.[0]?.message?.content ?? ''
}

const skillBody = (id: string) => {
  const raw = readFileSync(`data/prompt-skills/individual/${id}/SKILL.md`, 'utf8')
  return raw.split(/^---$/m).slice(2).join('---')
    .split('\n').filter(line => !line.startsWith('>')).join('\n').trim()
}

const REVIEW_CYCLES = Number(process.env.LIVE_CYCLES ?? 3)

describe.skipIf(process.env.SKIP_LIVE === '1')('实测：桥接让章纲 Skill 产出合规 JSON', () => {
  it.each(Array.from({ length: REVIEW_CYCLES }, (_, index) => index + 1))(
    '第 %i 次：天马-通用章节大纲 + 真实桥接说明 → 过校验器',
    async () => {
      const prompt = [
        skillBody('asset-tm-outline-plan'),
        outputShapeBridgeText('chapter-blueprint-directory', 'zh-CN'),
        TASK,
      ].join('\n\n')
      const content = await callModel(prompt)
      const items = parseBlueprintSemanticResponseText(content, [1, 2])
      expect(items).toHaveLength(2)
      for (const item of items) {
        expect(item.title).toBeTruthy()
        expect(item.characters.length).toBeGreaterThanOrEqual(1)
        for (const rel of item.relationshipHints) {
          expect(rel.from).toBeTruthy()
          expect(rel.to).toBeTruthy()
          expect(rel.relation).toBeTruthy()
        }
      }
    },
    240_000,
  )

  it('反证：不加桥接时同一份 Skill 过不了校验器', async () => {
    // 它输出 [{title, outline}]，缺 7 个必需字段。这条证明桥接不是多余的。
    const content = await callModel([skillBody('asset-tm-outline-plan'), TASK].join('\n\n'))
    expect(() => parseBlueprintSemanticResponseText(content, [1, 2])).toThrow()
  }, 240_000)
})
