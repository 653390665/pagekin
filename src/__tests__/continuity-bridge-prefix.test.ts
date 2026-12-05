import { describe, expect, it } from 'vitest'

import { outputShapeBridgeText } from '../shared/output-shape-bridge'
import { plotOutlinePurpose } from '../shared/plot-outline-contract'

/**
 * 守：续接桥在**真实生产路径**上也要生效。
 *
 * 现场（代码审查实测发现的静默失效）：
 *
 * 架构页「情节大纲」有两条路径——
 *   首轮整批：purpose = 'generate-plot-architecture'
 *   逐章续写：purpose = plotOutlinePurpose(n, mode) = 'plot-outline:chapter:n:normal'
 *
 * 而 `outputShapeBridgeText` 是按 purpose **精确查表**的，
 * 表里的 key 是 'generate-plot-architecture' 与 'plot-outline:chapter'。
 * 于是 'plot-outline:chapter:1:normal' 两个都匹配不上 → 返回空串。
 *
 * 后果：上一轮加的「不要写成小说正文」「不要发明世界观里不存在的机制」
 * 在生产逐章路径上**完全没有注入**。绑了章纲模板的作者会在逐章生成时
 * 重新遭遇「把大纲写成散文」——而界面一直显示「已绑定」。
 */

describe('续接桥在逐章请求上也要生效', () => {
  it('首轮整批的 purpose 能拿到桥接', () => {
    const text = outputShapeBridgeText('generate-plot-architecture', 'zh-CN')
    expect(text).toContain('续接规则')
    expect(text).toContain('结构大纲')
  })

  it('分批 / 续接的 purpose 靠前缀回退也能拿到', () => {
    for (const purpose of ['generate-plot-architecture-batch', 'generate-plot-architecture-resume']) {
      expect(outputShapeBridgeText(purpose, 'zh-CN'), `${purpose} 没拿到`).toContain('续接规则')
    }
  })

  it('逐章请求的 purpose 也拿到同一份桥接', () => {
    // 真实生产主路径：plot-outline:chapter:1:normal
    const purpose = plotOutlinePurpose(1, 'normal')
    expect(purpose).toBe('plot-outline:chapter:1:normal')

    const text = outputShapeBridgeText(purpose, 'zh-CN')
    expect(text, `逐章 purpose ${purpose} 没拿到桥接`).toContain('续接规则')
    // 这一句是防「把结构大纲写成小说正文」的关键
    expect(text).toContain('不要写成小说正文')
  })

  it('compact 模式与后续章号同样生效', () => {
    for (const [n, mode] of [[1, 'normal'], [2, 'compact'], [40, 'normal']] as const) {
      const text = outputShapeBridgeText(plotOutlinePurpose(n, mode), 'zh-CN')
      expect(text, `第 ${n} 章 ${mode} 没拿到桥接`).toContain('续接规则')
    }
  })

  it('逐章拿的是大纲桥接，不是世界观桥接', () => {
    const outline = outputShapeBridgeText('plot-outline:chapter:3:normal', 'zh-CN')
    const world = outputShapeBridgeText('generate-world-building', 'zh-CN')
    // 大纲桥要求「不要写成小说正文」；世界观桥要求「不要发明修炼等级」。各自只该有自己那条。
    expect(outline).toContain('不要写成小说正文')
    expect(world).toContain('修炼等级')
    expect(outline).not.toContain('修炼等级')
    expect(world).not.toContain('不要写成小说正文')
  })

  it('未知 purpose 仍然返回空（不能乱发桥接）', () => {
    expect(outputShapeBridgeText('完全不存在的步骤', 'zh-CN')).toBe('')
    expect(outputShapeBridgeText('', 'zh-CN')).toBe('')
    // 注意：`generate-plot-architecture-x` **会**命中，因为 `-x` 是同一注入点的后缀
    // （真实用途里就有 -batch / -resume）。前缀回退按「key + - 或 :」判定，
    // 所以这里要的是「不带分隔符的裸子串不命中」，而不是「任何后缀都不命中」。
    expect(outputShapeBridgeText('generate-plot-architectureX', 'zh-CN')).toBe('')
  })
})
