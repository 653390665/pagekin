import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 守住「故事前提」模板的两段式结构。
 *
 * 实测依据：原模板只做「收敛」（直接写一份 300–500 字的前提），
 * 模型产不出机制上真正不同的方向。改成两步后，模型自己就能给出
 * 5 个不同机制（救即自损 / 灾厄转移 / 消耗器官 / 被救者遗忘 / 反向受益），
 * 再选一个展开——质量明显高于「注入一份脑洞 Skill」，因为
 * 脑洞 Skill 是成品，不产生探索。
 *
 * 这条测试守的是**结构**，不是文案：只要有人把「先产候选」那一步删掉，
 * 就退回「只能收敛、不能发现」，而这件事在输出里不会被报错，只会变平庸。
 */
const source = readFileSync(resolve(process.cwd(), 'src/services/builtin-prompt-templates.ts'), 'utf8')

function premiseTemplate(): string {
  const start = source.indexOf("key: 'premise'")
  expect(start, '找不到 premise 模板').toBeGreaterThan(0)
  const block = source.slice(start, source.indexOf('systemSuffix', start))
  const m = block.match(/content: `([\s\S]*?)`,\s*$/)
  expect(m, 'premise 模板正文不是模板字符串').not.toBeNull()
  return m![1]
}

describe('故事前提模板：先发现，再收口', () => {
  const tpl = premiseTemplate()

  it('保留了「先给 N 个方向」这一步', () => {
    expect(tpl).toMatch(/第一步/)
    expect(tpl).toMatch(/5 个|五个/)
    // 关键：要求机制不同，不是修辞变体
    expect(tpl).toContain('机制')
  })

  it('保留了「选最强的一个再展开」这一步', () => {
    expect(tpl).toMatch(/第二步/)
    expect(tpl).toMatch(/选/)
  })

  it('四个小节仍然是最终产物', () => {
    for (const section of ['一句话前提', '核心冲突链', '金手指定位', '悬念骨架']) {
      expect(tpl, `缺小节：${section}`).toContain(section)
    }
  })

  it('要求候选之间真的不同（防止退化成同义改写）', () => {
    // 「如果两个候选的核心机制可以互换而不影响故事，说明你没想出 5 个」
    expect(tpl).toMatch(/可以互换|真正的不同|机制上真正不同/)
  })

  it('收口后仍然守字数与结构约束', () => {
    expect(tpl).toMatch(/30-50 字/)
    expect(tpl).toMatch(/约 100 字/)
  })
})
