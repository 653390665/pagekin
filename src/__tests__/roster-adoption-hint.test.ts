import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * 守「名单生成了但没采用」这条提示的触发条件。
 *
 * 背景：「AI 生成此节」只把结构化名单写进 characters_arch，
 * **不会**自动建角色卡——建卡是工作流里单独一步「确认采用角色提议」，
 * 单节生成不走那条流程。
 *
 * 于是会出现静默空档：名单看着填好了，角色记录却是空的，
 * 正文生成时按章注入的角色卡片自然也没有。
 *
 * 这条测试用源码断言锁住判据，因为要真跑 UI 需要整套角色 store。
 */

const SECTION = path.resolve(__dirname, '../components/stage/architecture/ArchitectureSection.tsx')
const STAGE = path.resolve(__dirname, '../components/stage/architecture/StageArchitecture.tsx')

describe('角色名单未采用的提示', () => {
  const section = readFileSync(SECTION, 'utf8')
  const stage = readFileSync(STAGE, 'utf8')

  it('判据是「这一节已生成 且 角色记录为空」', () => {
    expect(section).toContain('const rosterNotAdopted = cast && filled && rosterCount === 0')
  })

  it('只在角色名单那一节显示', () => {
    // rosterNotAdopted 的定义里必须有 cast 条件
    const line = section.split('\n').find(l => l.includes('rosterNotAdopted ='))
    expect(line, '找不到判据定义').toBeTruthy()
    expect(line).toContain('cast')
  })

  it('提示文案说清「生成名单 ≠ 建角色卡」', () => {
    expect(section).toContain('不会自动建角色卡')
    expect(section).toContain('按章注入')
  })

  it('提供「查看并采用」这个动作', () => {
    expect(section).toContain('查看并采用')
    expect(section).toContain('onOpenCast')
  })

  it('角色数量确实从角色 store 读出来传下去', () => {
    // useCastSummary 要返回 count，StageArchitecture 要把它传给每一节
    expect(stage).toContain('count: names.length')
    expect(stage).toContain('rosterCount={castCount}')
  })

  it('ArchitectureSection 的 props 里有 rosterCount', () => {
    expect(section).toContain('rosterCount: number')
  })
})
