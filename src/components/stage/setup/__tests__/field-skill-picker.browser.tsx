import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'
import { FieldSkillPicker } from '../FieldSkillPicker'

/**
 * 设定页字段级 Skill 选择器（甲方案：这里成为唯一入口）。
 *
 * 断言都用 container.textContent 而不是 page.getByRole：
 * 这个测试文件里没有挂载完整的应用外壳，前一条用例可能留下 Radix 的
 * scroll-lock/aria-hidden，把无障碍树污染掉。
 */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLDivElement | undefined
const invoke = vi.fn()
const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()

const userSkill = (name: string, displayName: string, extra: string[], language = 'bilingual') => ({
  name,
  baseDir: `managed://skills/${name}`,
  filePath: `managed://skills/${name}/SKILL.md`,
  content: [
    '---',
    `name: ${name}`,
    `display_name: ${displayName}`,
    `description: ${displayName}`,
    `language: ${language}`,
    'stage: planning',
    'kind: guidance',
    ...extra,
    '---',
    'Body.',
  ].join('\n'),
  bundle: { status: 'none' },
})

const bindingsFile = (bindings: Record<string, { guidance?: string }>) =>
  JSON.stringify({ version: 3, bindings })

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  invoke.mockReset()
  // 组件读绑定 / 列 Skill 都走 ipc.invoke，必须把 mock 挂到 window.aiNovelAPI 上，
  // 否则走的是真实实现，永远读不到这份 bindings 文件。
  Object.defineProperty(window, 'aiNovelAPI', {
    configurable: true,
    value: { invoke, on: () => () => {}, once: () => {}, send: () => {} },
  })
  useLocaleStore.getState().setLocale('zh-CN')
  useProjectStore.setState({
    currentProject: {
      id: 'project-skill-test',
      name: '测试小说',
      path: 'C:/novels/skill-project',
      // projectSessionContextFromProject 三个字段缺一不可，缺了就返回 null，
      // 于是绑定永远读不到、选择器永远是「选一份 Skill…」。
      sessionLease: 'lease-skill-test',
      novelConfig: { writingLanguage: 'zh-CN' },
    },
  } as never, true)
})

afterEach(() => {
  act(() => root?.unmount())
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

const clickButtonContaining = async (needle: string) => {
  const button = [...(container?.querySelectorAll('button') ?? [])]
    .find(node => node.textContent?.includes(needle))
  expect(button, `找不到含「${needle}」的按钮`).toBeTruthy()
  await act(async () => { button!.click() })
}

const selectAfterOpen = async () => vi.waitFor(() => {
  const node = container?.querySelector('select')
  expect(node).not.toBeNull()
  return node!
})

describe('设定页字段级 Skill 选择器', () => {
  it('shows a quiet prompt when nothing is bound', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return []
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    mount('generate-field-supporting-characters')
    await vi.waitFor(() => expect(container?.textContent).toContain('选一份 Skill'))
  })

  it('shows which skill the step will use once bound', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [userSkill('cast-card', 'Mushang cast card', ['applies_to: [generate-field-supporting-characters]'])]
      }
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') {
        return { success: true, content: bindingsFile({ 'generate-field-supporting-characters': { guidance: 'user:cast-card' } }) }
      }
      return { success: true }
    })
    mount('generate-field-supporting-characters')
    await vi.waitFor(() => expect(container?.textContent).toContain('用「Mushang cast card」'))
  })

  it('offers the skill and writes the binding to this step', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [userSkill('cast-card', 'Mushang cast card', ['applies_to: [generate-field-supporting-characters]'])]
      }
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    mount('generate-field-supporting-characters')

    await clickButtonContaining('选一份 Skill')
    const select = await selectAfterOpen()
    expect([...select.querySelectorAll('option')].map(option => option.textContent))
      .toContain('Mushang cast card（为这一步写的）')

    await act(async () => {
      select.value = 'user:cast-card'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith(
      'fs:write-file',
      expect.stringContaining('writing-skills.json'),
      expect.stringContaining('"generate-field-supporting-characters"'),
      expect.anything(),
      expect.anything(),
    ))
  })

  it('does not offer skills in the wrong language or that are incompatible', async () => {
    const broken = {
      name: 'broken',
      baseDir: 'managed://skills/broken',
      filePath: 'managed://skills/broken/SKILL.md',
      content: [
        '---', 'name: broken', 'display_name: Broken', 'description: Broken',
        'language: bilingual', 'stage: planning', 'kind: guidance', '---',
        'Run the script at scripts/build.sh before writing.',
      ].join('\n'),
      bundle: { status: 'none' },
    }
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [
          userSkill('cast-card', 'Cast card', ['applies_to: [generate-field-supporting-characters]']),
          userSkill('english-only', 'English only', [], 'en-US'),
          broken,
        ]
      }
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    mount('generate-field-supporting-characters')
    await clickButtonContaining('选一份 Skill')
    const select = await selectAfterOpen()
    const labels = [...select.querySelectorAll('option')].map(option => option.textContent ?? '')
    expect(labels.some(label => label.includes('Cast card'))).toBe(true)
    // 英文专用：中文书里不列
    expect(labels.some(label => label.includes('English only'))).toBe(false)
    // 依赖脚本：兼容性检查会判不可用
    expect(labels.some(label => label.includes('Broken'))).toBe(false)
  })
})
