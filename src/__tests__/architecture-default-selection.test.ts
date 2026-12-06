import { describe, expect, it } from 'vitest'

import { ARCH_STEP_ORDER, createDefaultArchitectureSelection } from '../services/architecture-step-selection'

/**
 * 守「四节都确认后还能重新生成架构」。
 *
 * 现场：四节全确认时，主按钮变成「下一步：章节蓝图」，
 * 重新生成的入口挪进「更多 → AI 生成架构…」。而打开后默认是**全不勾**：
 *
 *   已选 0 / 4
 *   请至少勾选一节
 *   [开始生成 0 项]  ← 禁用
 *
 * 作者会以为「做完之后就不能重做了」。
 *
 * 进到这个对话框本身就是要重做，勾着的就是会被覆盖的。
 * 所以全确认时默认全选，右侧仍逐节标「覆盖」，作者可以取消不想动的。
 */

const all = { premise: true, characters: true, worldbuilding: true, synopsis: true }
const none = { premise: false, characters: false, worldbuilding: false, synopsis: false }

describe('架构生成对话框的默认勾选', () => {
  it('一节都没生成 → 全选（这是首次生成）', () => {
    const selected = createDefaultArchitectureSelection(none)
    for (const step of ARCH_STEP_ORDER) expect(selected[step]).toBe(true)
  })

  it('部分确认 → 只勾还没确认的那几节', () => {
    const selected = createDefaultArchitectureSelection({ ...none, premise: true, characters: true })
    expect(selected.premise).toBe(false)
    expect(selected.characters).toBe(false)
    expect(selected.worldbuilding).toBe(true)
    expect(selected.synopsis).toBe(true)
  })

  it('四节全确认 → 默认全选（不能是「全不勾 + 按钮禁用」）', () => {
    const selected = createDefaultArchitectureSelection(all)
    for (const step of ARCH_STEP_ORDER) {
      expect(selected[step], `四节全确认时 ${step} 应默认勾上，否则作者以为不能重生成`).toBe(true)
    }
  })

  it('明确指定「AI 生成此节」时，那一节一定勾上，已确认的节不被带入', () => {
    // 四节都已确认 → 指定某一节重做
    const selected = createDefaultArchitectureSelection(all, ['worldbuilding'])
    expect(selected.worldbuilding).toBe(true)
    // 已确认的其余三节不该被自动勾上（那等于悄悄覆盖它们）
    expect(selected.premise).toBe(false)
    expect(selected.characters).toBe(false)
    expect(selected.synopsis).toBe(false)
  })

  it('指定节时仍会补上「还没生成」的节（与旧行为一致）', () => {
    // 点「生成世界观」时，前提和角色若还没生成，一并补上是合理默认
    const selected = createDefaultArchitectureSelection(none, ['synopsis'])
    expect(selected.synopsis).toBe(true)
    expect(selected.premise).toBe(true)
    expect(selected.characters).toBe(true)
    expect(selected.worldbuilding).toBe(true)
  })

  it('指定节 + 部分已确认 → 只补未确认的，已确认的不动', () => {
    const selected = createDefaultArchitectureSelection(
      { premise: true, characters: false, worldbuilding: true, synopsis: false },
      ['characters'],
    )
    expect(selected.characters).toBe(true)
    expect(selected.synopsis).toBe(true)   // 未生成，自动补上
    expect(selected.premise).toBe(false)   // 已确认，不覆盖
    expect(selected.worldbuilding).toBe(false)
  })
})
