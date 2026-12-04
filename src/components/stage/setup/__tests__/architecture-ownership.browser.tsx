import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

/**
 * 守「谁说了算」在界面上看得见。
 *
 * 背景：project_core 里两组列存着同一件事——
 *   world_setting 设定页·世界观      worldbuilding 架构页·世界观
 *   core_outline  设定页·核心大纲    premise       架构页·故事前提
 *
 * 分开是刻意的，但取舍只活在代码里：界面上两栏长得一样、都能编辑，
 * 作者看不出哪个才是正文要用的那份。
 *
 * 实际后果：作者在设定页写了 1433 字，架构页显示「待生成」，
 * 于是以为没写、再去生成；而正文以架构为准，那 1433 字被静默让位。
 *
 * 这里守住：架构有内容 → 设定页那一栏只读、不给 AI 按钮、写明去哪改。
 * 架构清空 → 立刻恢复可编辑（不能让作者被永久锁在一个只读框里）。
 */

import StageSetup from '../StageSetup'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const invoke = vi.fn()
let root: Root | undefined
let host: HTMLDivElement | undefined

const PATH = 'C:/novels/ownership-project'

const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()

function project(config: Record<string, unknown> = {}) {
  useProjectStore.setState({
    currentProject: {
      id: 'ownership-test',
      name: '设定归属测试',
      path: PATH,
      sessionLease: 'lease-ownership',
      novelConfig: {
        genre: '悬疑', targetAudience: '全龄', subGenre: '', totalChapters: 100,
        wordsPerChapter: 3000, plotStructure: 'three_act', narrativePOV: 'third_limited',
        coreOutline: '雾钟提前一刻响起。', worldSetting: '旧港以潮汐计时。',
        goldenFinger: '', protagonistProfile: '', supportingCharacters: '',
        globalGuidance: '', writingStyle: '', referenceWorks: '', bookSynopsis: '',
        writingLanguage: 'zh-CN',
        ...config,
      },
    },
  } as never)
}

/** 架构那两列分别有什么内容。 */
function coreContents(premise: string, worldbuilding: string) {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'db:project-core-get') return { premise, worldbuilding }
    if (channel === 'skills:list-user') return []
    if (channel === 'fs:list-dir') return []
    if (channel === 'fs:check-exists') return false
    return { success: true }
  })
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  invoke.mockReset()
  // useArchitectureOwnership 读架构内容走 ipc.invoke → window.aiNovelAPI
  Object.defineProperty(window, 'aiNovelAPI', {
    configurable: true,
    value: { invoke, on: () => () => {}, once: () => {}, send: () => {} },
  })
  useLocaleStore.getState().setLocale('zh-CN')
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
  useProjectStore.setState(originalProjectState, true)
  useLocaleStore.setState(originalLocaleState, true)
  vi.restoreAllMocks()
})

async function mount() {
  await act(async () => {
    root = createRoot(host!)
    root.render(<StageSetup projectKey={PATH} />)
  })
}

const sheetRow = (name: string) => [...host!.querySelectorAll('.stage-setup-row')]
  .find(row => row.querySelector('label')?.textContent === name)!
const outlineArea = () => host!.querySelector<HTMLTextAreaElement>('.stage-setup-outline-input')!
const aiButtonByName = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')]
  .find(button => button.getAttribute('aria-label') === label)

describe('架构已有内容时，设定页那一栏交给架构页', () => {
  it('世界观：架构有内容 → 只读、不给 AI 按钮、写明去哪改', async () => {
    project()
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mount()

    const area = await vi.waitFor(() => {
      const found = sheetRow('世界观').querySelector<HTMLTextAreaElement>('textarea')!
      expect(found.readOnly).toBe(true)
      return found
    })
    expect(area.readOnly).toBe(true)
    // AI 按钮不再出现——在这里点也不生效，留着只会误导
    expect(aiButtonByName('AI 生成「世界观」')).toBeUndefined()
    // 说明里要说清「去架构页改」
    const desc = sheetRow('世界观').querySelector('.stage-setup-row-desc')!.textContent ?? ''
    expect(desc).toContain('由架构页')
    expect(desc).toContain('去架构页')
  })

  it('核心大纲：架构有故事前提 → 同样变只读', async () => {
    project()
    coreContents('雾钟提前一刻响起，全城停摆。'.repeat(10), '')
    await mount()

    await vi.waitFor(() => expect(outlineArea().readOnly).toBe(true))
    expect(aiButtonByName('AI 生成「核心大纲」')).toBeUndefined()
    expect(host!.querySelector('.stage-setup-outline-foot')!.textContent).toContain('故事前提')
  })

  it('架构清空 → 立刻恢复可编辑（不能把作者永久锁死）', async () => {
    project()
    coreContents('', '')
    await mount()

    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    await act(async () => { await Promise.resolve() })
    expect(sheetRow('世界观').querySelector<HTMLTextAreaElement>('textarea')!.readOnly).toBe(false)
    expect(aiButtonByName('AI 生成「世界观」')).toBeDefined()
    expect(outlineArea().readOnly).toBe(false)
  })

  it('只有世界观被接管时，核心大纲仍然可编辑', async () => {
    project()
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mount()

    await vi.waitFor(() => expect(sheetRow('世界观').querySelector<HTMLTextAreaElement>('textarea')!.readOnly).toBe(true))
    // 两组是独立的，不能一处接管就全部锁上
    expect(outlineArea().readOnly).toBe(false)
    expect(aiButtonByName('AI 生成「核心大纲」')).toBeDefined()
  })

  it('读不到架构内容时不锁（宁可可编辑，也不要把人锁在空框里）', async () => {
    project()
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'db:project-core-get') throw new Error('READ_FAILED')
      if (channel === 'skills:list-user') return []
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    await mount()

    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    await act(async () => { await Promise.resolve() })
    expect(sheetRow('世界观').querySelector<HTMLTextAreaElement>('textarea')!.readOnly).toBe(false)
  })
})
