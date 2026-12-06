import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

/**
 * 模拟点击：在架构页「情节大纲」那一格绑 Skill，绑定写到哪个键？
 *
 * 这一轮修的就是这里：原来那格映射 `generate-plot-architecture`，
 * 而生产逐章路径发的是 `plot-outline:chapter:<n>:normal`。
 * 结果作者绑了、界面显示「用「X」」、逐章生成却拿不到。
 *
 * 这份测试从用户动作出发：点开选择器 → 选一份 → 看写进文件的键是什么。
 */

import { FieldSkillPicker } from '../FieldSkillPicker'
import { STAGE_INJECTION_POINT } from '../stage-injection-points'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const invoke = vi.fn()
let root: Root | undefined
let container: HTMLDivElement | undefined

const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()

const userSkill = (name: string, displayName: string, appliesTo: string) => ({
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
    `applies_to: [${appliesTo}]`,
    '---',
    'Body.',
  ].join('\n'),
  bundle: { status: 'none' },
})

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
      id: 'arch-bind-test',
      name: '架构绑定',
      path: 'C:/novels/arch-bind',
      sessionLease: 'lease-arch',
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

function mount(purpose: string) {
  act(() => {
    root = createRoot(container!)
    root.render(<FieldSkillPicker purpose={purpose} />)
  })
}

describe('架构页「情节大纲」的绑定落到生产实际用的键', () => {
  it('那一格映射到 plot-outline:chapter', () => {
    expect(STAGE_INJECTION_POINT['arch:synopsis']).toBe('plot-outline:chapter')
  })

  it('选一份 Skill 后，写进文件的是 plot-outline:chapter 这个键', async () => {
    // 给两份候选，才会走「下拉」分支（一份走勾选框）
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [
          userSkill('outline-a', '万字长篇大纲', 'generate-plot-architecture, plot-outline:chapter'),
          userSkill('outline-b', '章纲模板', 'generate-plot-architecture, plot-outline:chapter'),
        ]
      }
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })

    mount(STAGE_INJECTION_POINT['arch:synopsis'])
    // 等候选加载出来
    const trigger = await vi.waitFor(() => {
      const found = [...(container?.querySelectorAll('button') ?? [])]
        .find(node => node.textContent?.includes('选一份 Skill'))
      expect(found, '选择器没有出现').toBeTruthy()
      return found!
    })
    await act(async () => { trigger.click() })

    const select = await vi.waitFor(() => {
      const node = container?.querySelector('select')
      expect(node).not.toBeNull()
      return node!
    })
    await act(async () => {
      select.value = 'user:outline-a'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })

    // 写进 writing-skills.json 的内容里，键必须是生产实际用的那个
    await vi.waitFor(() => {
      const writeCall = invoke.mock.calls.find(([channel]) => channel === 'fs:write-file')
      expect(writeCall, '没有发起写文件').toBeTruthy()
      const [, filePath, content] = writeCall as [string, string, string]
      expect(filePath).toContain('writing-skills.json')
      expect(content).toContain('"plot-outline:chapter"')
      // 不能写进旧键——那正是这一轮修的 bug
      expect(content).not.toContain('"generate-plot-architecture"')
    })
  })
})
