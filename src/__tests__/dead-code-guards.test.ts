import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 守「死字段 / 死代码」不要被重新接上。
 *
 * 这一类问题的共同点：它们**现在无害**，但看起来像一个正常的入口。
 * 下一个人要修相关功能时，很可能去写它、然后发现怎么都不生效——
 * 或者更糟，把它接回去，引发与现有合同的冲突。
 */

const ROOT = process.cwd()

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === '__tests__') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

const productionFiles = [
  ...walk(path.join(ROOT, 'src')),
  ...walk(path.join(ROOT, 'electron')),
]

function filesMatching(pattern: RegExp): string[] {
  return productionFiles.filter(file => pattern.test(readFileSync(file, 'utf8')))
}

describe('character_states 是死字段', () => {
  it('没有业务代码读它', () => {
    /*
     * 角色状态现在由 `character_state_nodes`（按章、带 provenance）维护。
     * `project_core.character_states` 保留列是为了旧库兼容，但它不该被读。
     *
     * 允许出现的地方：repository 的字段映射（schema 层）、clear 逻辑、
     * 以及「它不属于生成源」的排除清单。
     */
    const readers = filesMatching(/characterStates:\s*row\.character_states/)
    // 只有 repository 的 read 映射可以有；别的地方不该出现
    expect(readers.length, '有人开始读 character_states 了').toBeLessThanOrEqual(1)
  })

  it('没有界面写它', () => {
    /*
     * `updateCharacterStates` 在 store 上存在（旧 API），但**不该有 UI 调用**。
     * 现在只有测试用它验证「关闭项目时未提交状态的处理」。
     */
    const callers = productionFiles.filter(file => {
      const text = readFileSync(file, 'utf8')
      return /updateCharacterStates\(/.test(text) && !/stores\/project-store\.ts$/.test(file)
    })
    expect(callers, `这些文件开始写 character_states 了：${callers.join(', ')}`).toHaveLength(0)
  })
})

describe('style-presets 已删除', () => {
  it('文件不存在', () => {
    /*
     * 它有 4 个导出、163 行、零引用。危险之处在于 `applyPreset` 会**整段覆盖**
     * `globalGuidance`——与 4–8 条 / ≤600 字的合同冲突。
     * 一旦有人把它接回去，就会绕过合同。
     */
    expect(filesMatching(/style-presets/), '有人把 style-presets 接回来了').toHaveLength(0)
  })
})

describe('blueprints.notes 不进正文 prompt', () => {
  it('正文链路不读 notes', () => {
    /*
     * 界面文案已经改成「手写只用于一致性检查，不会进入正文提示词」。
     * 如果哪天有人把 notes 接进写稿 prompt，那句文案就变成谎言，
     * 而这个测试会红——提醒他同时把文案改回去。
     */
    const draft = readFileSync(
      path.join(ROOT, 'src/services/workflows/commands/generate-draft.command.ts'),
      'utf8',
    )
    const materials = readFileSync(
      path.join(ROOT, 'src/services/workflows/chapter-materials.ts'),
      'utf8',
    )
    expect(draft).not.toMatch(/blueprint\w*\.notes/)
    expect(materials).not.toMatch(/blueprint\w*\.notes/)
  })
})
