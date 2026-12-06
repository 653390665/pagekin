import { describe, expect, it } from 'vitest'

import { outputShapeBridgeText } from '../shared/output-shape-bridge'
import { plotOutlinePurpose } from '../shared/plot-outline-contract'

/**
 * 守「输出密度按这一次请求写几章区分」。
 *
 * 同一份续接桥被两条路径共用：
 *
 *   首轮整批  generate-plot-architecture   → 一次写多章
 *   逐章续写  plot-outline:chapter:<n>:…   → 一次只写一章
 *
 * 原来只有一份「每一章给出…」的文案。逐章路径上它靠后面的
 * `plotOutlineRequestContract`（「本次只写第 N 章」）压住才没出事——
 * 实测两轮都没写出多章。但那属于「靠别的文案兜底」：
 * 措辞一变、或者某份 Skill 的写法更强硬，隐患就会露出来。
 *
 * 现在按 purpose 分派，两条路径各说各的。
 */

describe('续接桥的输出密度按路径区分', () => {
  it('批量路径：说「每一章」（这一次要写多章）', () => {
    const text = outputShapeBridgeText('generate-plot-architecture', 'zh-CN')
    expect(text).toContain('每一章')
    expect(text).not.toContain('本次只写一章')
  })

  it('批量的后缀（-batch / -resume）也走「每一章」', () => {
    for (const purpose of ['generate-plot-architecture-batch', 'generate-plot-architecture-resume']) {
      const text = outputShapeBridgeText(purpose, 'zh-CN')
      expect(text, `${purpose} 应该按批量处理`).toContain('每一章')
    }
  })

  it('逐章路径：说「本次只写一章」，不再说「每一章」', () => {
    const text = outputShapeBridgeText(plotOutlinePurpose(1, 'normal'), 'zh-CN')
    expect(text).toContain('本次只写一章')
    expect(text).toContain('不要写其他章')
    // 这一句在逐章请求里是矛盾的——一次只要一章
    expect(text).not.toContain('每一章给出')
  })

  it('逐章的各章号、两种模式都一样', () => {
    for (const [n, mode] of [[1, 'normal'], [2, 'compact'], [40, 'normal']] as const) {
      const text = outputShapeBridgeText(plotOutlinePurpose(n, mode), 'zh-CN')
      expect(text, `第 ${n} 章 ${mode}`).toContain('本次只写一章')
    }
  })

  it('两条路径都保留「不要写成小说正文」', () => {
    for (const purpose of ['generate-plot-architecture', plotOutlinePurpose(1, 'normal')]) {
      expect(outputShapeBridgeText(purpose, 'zh-CN')).toContain('不要写成小说正文')
    }
  })

  it('英文路径同样区分', () => {
    const batch = outputShapeBridgeText('generate-plot-architecture', 'en-US')
    const perChapter = outputShapeBridgeText(plotOutlinePurpose(1, 'normal'), 'en-US')
    expect(batch).toContain('for each chapter')
    expect(perChapter).toContain('exactly one chapter')
    expect(perChapter).not.toContain('for each chapter')
  })

  it('世界观那一步不受影响（它没有逐章路径）', () => {
    const text = outputShapeBridgeText('generate-world-building', 'zh-CN')
    expect(text).toContain('续接规则')
    expect(text).not.toContain('本次只写一章')
  })
})
