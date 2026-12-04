import { describe, expect, it } from 'vitest'

import { EN_US_BUILTIN_PROMPTS } from '../services/prompt-language'
import { BUILTIN_PROMPTS } from '../services/builtin-prompt-templates'

/**
 * 中英两版的「故事前提」模板必须同构。
 *
 * 现场：中文版是**两步式**——先给 5 个机制不同的方向，再挑一个展开成四小节。
 * 英文版长期是**一步式**（直接产 300–500 字四小节），没人发现。
 *
 * 后果不是文案不一致，而是行为不一致：
 * 库里 5 份脑洞 Skill 被声明为「可用在 generate-core-seed」，它们的价值是
 * 「先铺开多个候选」。中文书里这正好对得上模板；英文书里模板只要一份，
 * 于是 Skill 和方法互相打架——同一份 Skill 在两种语言下一个有效一个添乱。
 *
 * 这个测试守的是「结构」不是「措辞」：两种语言都必须让模型先发散再收口。
 */

const ZH = BUILTIN_PROMPTS.find(t => t.key === 'premise')!.content
const EN = EN_US_BUILTIN_PROMPTS.premise.content

describe('故事前提模板：中英同构', () => {
  it('中文版仍然是两步式（先候选、再展开）', () => {
    expect(ZH).toContain('第一步')
    expect(ZH).toContain('第二步')
    expect(ZH).toContain('5 个')
  })

  it('英文版也必须是两步式', () => {
    expect(EN).toContain('Stage 1')
    expect(EN).toContain('Stage 2')
    expect(EN).toMatch(/5 premise candidates/)
  })

  it('英文版没有退回「只产一份」', () => {
    // 旧版原话：Produce a structured 300–500 word premise
    expect(EN).not.toMatch(/Produce a structured 300–500 word premise with exactly these/)
    // 必须明确要求多候选「机制不同」，否则模型会写 5 个同义词
    expect(EN).toMatch(/genuinely different in mechanism/i)
  })

  it('两种语言都保留了四小节，且标题一一对应', () => {
    for (const heading of ['Logline', 'Core Conflict Chain', 'Central Advantage', 'Suspense Framework']) {
      expect(EN, `英文版缺 ${heading}`).toContain(`## ${heading}`)
    }
    for (const heading of ['一句话前提', '核心冲突', '金手指定位', '悬念骨架']) {
      expect(ZH, `中文版缺 ${heading}`).toContain(`## ${heading}`)
    }
  })
})
