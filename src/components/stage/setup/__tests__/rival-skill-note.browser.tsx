import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

/**
 * 守「同一段链路上两份方法档同时绑」的提示。
 *
 * 实测证据：世界观与大纲**同时绑** Skill 时，两份 Skill 的模板都要求
 * 重新定义金手指/力量体系，而输入里已经有上游产物，于是同一件事被
 * 独立采样两次，结果对不上。
 *
 *   同一份输入跑三次，「白香配方归谁」得到三个版本
 *   有一次大纲还发明了世界观里不存在的「听召契」，撑起 3 章主线
 *
 * 只绑一个时几乎不冲突。所以这里不是禁止，是在两个都绑时提醒一句，
 * 让作者自己决定要不要只留一处。
 */

import { FieldSkillPicker } from '../FieldSkillPicker'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLDivElement | undefined
const invoke = vi.fn()

const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()

const skill = (name: string, displayName: string) => ({
  name,
  baseDir: `managed://skills/${name}`,
  filePath: `managed://skills/${name}/SKILL.md`,
  content: [
    '---',
    `name: ${name}`,
    `display_name: ${displayName}`,
    `description: ${displayName}`,
    'language: zh-CN',
    'stage: planning',
    'kind: guidance',
    '---',
    'Body.',
  ].join('\n'),
  bundle: { status: 'none' },
})

const bindingsFile = (bindings: Record<string, { guidance?: string }>) =>
  JSON.stringify({ version: 3, bindings })

function mount(purpose: string) {
  act(() => {
    root = createRoot(container!)
    root.render(<FieldSkillPicker purpose={purpose} />)
  })
}

/** 让 skill 列表与 bindings 都可控。 */
function mockSkills(skills: unknown[], bindings: Record<string, { guidance?: string }>) {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'skills:list-user') return skills
    if (channel === 'fs:list-dir') return []
    if (channel === 'fs:check-exists') return true
    if (channel === 'fs:read-file') return { success: true, content: bindingsFile(bindings) }
    return { success: true }
  })
}

const rivalNote = () => container?.querySelector('[data-rival-skill]')?.textContent ?? ''

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  invoke.mockReset()
  Object.defineProperty(window, 'aiNovelAPI', {
    configurable: true,
    value: { invoke, on: () => () => {}, once: () => {}, send: () => {} },
  })
  useLocaleStore.getState().setLocale('zh-CN')
  useProjectStore.setState({
    currentProject: {
      id: 'rival-test',
      name: '提示测试',
      path: 'C:/novels/rival',
      sessionLease: 'lease-rival',
      novelConfig: { writingLanguage: 'zh-CN' },
    },
  } as never, true)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
  useProjectStore.setState(originalProjectState, true)
  useLocaleStore.setState(originalLocaleState, true)
  vi.restoreAllMocks()
})

const bothSkills = [
  skill('world-skill', '超宏大世界观生成'), // 声明 applies_to 才对上「只有一个候选」的分支
  skill('outline-skill', '万字长篇大纲'),
]

describe('世界观 / 大纲两份方法档同时绑时给出提示', () => {
  it('世界观格：大纲格已绑 → 提示两句会互相打架', async () => {
    const withApplies = bothSkills.map((s, i) => ({
      ...s,
      content: s.content.replace('kind: guidance', `kind: guidance\napplies_to: [${i === 0 ? 'generate-world-building' : 'generate-plot-architecture'}]`),
    }))
    mockSkills(withApplies, {
      'generate-world-building': { guidance: 'user:world-skill' },
      'generate-plot-architecture': { guidance: 'user:outline-skill' },
    })
    mount('generate-world-building')

    await vi.waitFor(() => expect(rivalNote()).toContain('万字长篇大纲'))
    expect(rivalNote()).toContain('只在一处绑')
  })

  it('只绑一处时不提示（只绑一个几乎不冲突）', async () => {
    const withApplies = bothSkills.map((s, i) => ({
      ...s,
      content: s.content.replace('kind: guidance', `kind: guidance\napplies_to: [${i === 0 ? 'generate-world-building' : 'generate-plot-architecture'}]`),
    }))
    mockSkills(withApplies, {
      'generate-world-building': { guidance: 'user:world-skill' },
    })
    mount('generate-world-building')

    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    await act(async () => { await Promise.resolve() })
    expect(rivalNote()).toBe('')
  })

  it('不相关的注入点不提示（正文、角色那些没有搭档）', async () => {
    const cast = [{
      ...skill('cast-skill', '主角详档'),
      content: skill('cast-skill', '主角详档').content.replace('kind: guidance', 'kind: guidance\napplies_to: [generate-field-protagonist-profile]'),
    }]
    mockSkills(cast, {
      'generate-field-protagonist-profile': { guidance: 'user:cast-skill' },
      'generate-plot-architecture': { guidance: 'user:outline-skill' },
    })
    mount('generate-field-protagonist-profile')

    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    await act(async () => { await Promise.resolve() })
    expect(rivalNote()).toBe('')
  })
})
