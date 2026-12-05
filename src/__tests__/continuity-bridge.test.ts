import { describe, expect, it } from 'vitest'

import { OUTPUT_SHAPE_BRIDGES, outputShapeBridgeText } from '../shared/output-shape-bridge'

/**
 * 守「续接桥」：世界观与大纲两步，Skill 模板会要求把金手指/力量体系
 * 「再定义一遍」，而它们各自的输入里已经有上游产物了。
 *
 * 实测证据（三步全跑通，3 个样本）：
 *
 *   同一份输入跑三次，「白香配方归谁」出现三个版本：
 *     世界观：卫昭持有配方
 *     大纲：  沈青梧自制，卫昭不知道
 *     大纲后文：卫昭交出配方
 *
 *   样本 1 里大纲还发明了「听召契」——世界观里完全不存在，
 *   却撑起了第 38-40 章的主线。
 *
 *   另外大纲那一步的 Skill 是「章纲模板」（要场景描述、危机展现、结尾钩子），
 *   绑在全書大纲上会把 40 章结构大纲写成 5 章 9.3k 字的小说正文，
 *   8000 token 下只出 4 章、校验不通过、整批不保存。
 *
 * 所以这两步必须有桥接：允许按 Skill 的方法写，但禁止重定义上游已定的事。
 */

describe('续接桥：世界观与大纲不许重定义上游', () => {
  it('两个注入点都注册了续接桥', () => {
    for (const point of ['generate-world-building', 'generate-plot-architecture']) {
      const bridge = OUTPUT_SHAPE_BRIDGES[point]
      expect(bridge, `${point} 没有桥接`).toBeTruthy()
      expect(bridge.kind, `${point} 应是续接桥`).toBe('continuity')
    }
  })

  it('世界观那步：明确说金手指与主角身份以上游为准', () => {
    const text = outputShapeBridgeText('generate-world-building', 'zh-CN')
    expect(text).toContain('续接规则')
    expect(text).toContain('故事前提')
    expect(text).toContain('金手指')
    expect(text).toContain('主角')
  })

  it('世界观那步：禁止为填满「力量体系」而发明修炼等级', () => {
    const text = outputShapeBridgeText('generate-world-building', 'zh-CN')
    expect(text).toContain('修炼等级')
    expect(text).toContain('炼气')
    // 也要挡住「把账房之子改成资源中间商」这类身份替换
    expect(text).toContain('改写成更好用的版本')
  })

  it('大纲那步：禁止发明世界观里不存在的核心机制', () => {
    const text = outputShapeBridgeText('generate-plot-architecture', 'zh-CN')
    expect(text).toContain('不要发明')
    expect(text).toContain('世界观里不存在')
  })

  it('大纲那步：明确要结构大纲、不要写成小说正文', () => {
    const text = outputShapeBridgeText('generate-plot-architecture', 'zh-CN')
    expect(text).toContain('结构大纲')
    expect(text).toContain('不要写成小说正文')
    // 实测里 40 章被写成 5 章散文，这句是那条失败的防线
    expect(text).toContain('场景描述')
  })

  it('英文版同样生成（不能只有中文有桥接）', () => {
    for (const point of ['generate-world-building', 'generate-plot-architecture']) {
      const en = outputShapeBridgeText(point, 'en-US')
      expect(en, `${point} 英文版为空`).toContain('Continuity rules')
      expect(en).toContain('upstream')
    }
  })
})

describe('没有破坏已有的章纲 JSON 桥', () => {
  it('章纲那一步仍然只输出 JSON', () => {
    const text = outputShapeBridgeText('chapter-blueprint-directory', 'zh-CN')
    expect(text).toContain('最终只输出下面这个 JSON')
    expect(text).toContain('blueprints')
  })

  it('收敛桥已经回滚，故事前提不再走桥接', () => {
    // 上一轮实测：脑洞 Skill 与两步式模板同向，加桥接与不加输出无差别，
    // 所以最终没有保留收敛桥，只解除了退役。
    expect(OUTPUT_SHAPE_BRIDGES['generate-core-seed']).toBeUndefined()
    expect(outputShapeBridgeText('generate-core-seed', 'zh-CN')).toBe('')
  })

  it('正文、审稿这类步骤仍然不加桥接', () => {
    for (const point of ['chapter-draft', 'review-chapter', 'refine-draft']) {
      expect(outputShapeBridgeText(point, 'zh-CN'), `${point} 不该有桥接`).toBe('')
    }
  })
})
