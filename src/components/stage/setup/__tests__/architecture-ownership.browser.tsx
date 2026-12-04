import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

/**
 * 守「世界观拆成两种粒度」这条分工。
 *
 *   project_core 里两组列：
 *     world_setting  设定页·「世界观 · 骨架」  作者拍板，架构的输入
 *     worldbuilding  架构页·「世界观 · 完整版」AI 展开，正文用这份
 *
 * 它们不是重复，是「输入」和「产物」。三条规则要守住：
 *
 *   1. 骨架永远可编辑 —— 它是作者的东西，不能被 AI 的产物锁住
 *   2. 架构展开过之后，界面上要说清完整版在哪、正文用哪份
 *   3. 架构清空 → 提示消失（不能一直挂着一句过时的话）
 *
 * 反例是之前的做法：架构有内容就把设定页那栏 readOnly 锁上。
 * 但框里显示的仍是设定页自己的值（可能是空的），作者看到的是
 * 「一个空盒子，锁着，写着由架构页维护」——比不提示更困惑。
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
const archExpandedNote = (root: ParentNode) => root.querySelector('[data-arch-expanded]')?.textContent ?? ''

describe('世界观：骨架与完整版各自独立', () => {
  it('设定页那栏叫「世界观 · 骨架」', async () => {
    project()
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    // 名字里带上粒度，作者才分得清哪个是输入
    expect(host!.textContent).toContain('世界观 · 骨架')
  })

  it('架构已展开 → 骨架仍然可编辑，AI 生成按钮仍在', async () => {
    project()
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mount()

    const area = await vi.waitFor(() => {
      const found = sheetRow('世界观 · 骨架').querySelector<HTMLTextAreaElement>('textarea')!
      expect(archExpandedNote(sheetRow('世界观 · 骨架'))).toContain('完整版')
      return found
    })
    // 骨架是作者的东西，不能被 AI 的产物锁住
    expect(area.readOnly).toBe(false)
    // 想重新生成骨架时，按钮得在
    expect(aiButtonByName('AI 生成「世界观 · 骨架」')).toBeDefined()
  })

  it('架构已展开 → 提示写明正文用哪份、改完要重跑架构', async () => {
    project()
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mount()

    await vi.waitFor(() => expect(archExpandedNote(sheetRow('世界观 · 骨架'))).toContain('完整版'))
    const note = archExpandedNote(sheetRow('世界观 · 骨架'))
    expect(note).toContain('正文')
    expect(note).toContain('重新生成架构')
  })

  it('架构未展开 → 不显示那条提示（不能挂一句过时的话）', async () => {
    project()
    coreContents('', '')
    await mount()

    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    await act(async () => { await Promise.resolve() })
    expect(archExpandedNote(sheetRow('世界观 · 骨架'))).toBe('')
    expect(sheetRow('世界观 · 骨架').querySelector<HTMLTextAreaElement>('textarea')!.readOnly).toBe(false)
  })

  it('核心大纲同样：架构展开过也能改，并提示重跑', async () => {
    project()
    coreContents('雾钟提前一刻响起，全城停摆。'.repeat(10), '')
    await mount()

    await vi.waitFor(() => expect(host!.querySelector('[data-arch-expanded]')).not.toBeNull())
    expect(outlineArea().readOnly).toBe(false)
    expect(aiButtonByName('AI 生成「核心大纲」')).toBeDefined()
    expect(host!.textContent).toContain('重新生成架构')
  })

  it('只有世界观被展开时，核心大纲不受影响', async () => {
    project()
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mount()

    await vi.waitFor(() => expect(archExpandedNote(sheetRow('世界观 · 骨架'))).toContain('完整版'))
    // 两组独立，不能一处展开就两处都提示
    expect(archExpandedNote(host!.querySelector('.stage-setup-outline')!)).toBe('')
  })

  it('读不到架构内容时不提示、不锁（宁可当没展开）', async () => {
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
    expect(sheetRow('世界观 · 骨架').querySelector<HTMLTextAreaElement>('textarea')!.readOnly).toBe(false)
    expect(archExpandedNote(sheetRow('世界观 · 骨架'))).toBe('')
  })
})
