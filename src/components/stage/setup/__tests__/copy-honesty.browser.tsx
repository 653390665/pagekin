import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

/**
 * 守「界面不说不成立的话」。
 *
 * 三条都是界面审查实测发现的——文案与行为不一致，作者照着读会被误导。
 */

import StageSetup from '../StageSetup'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const invoke = vi.fn()
let root: Root | undefined
let host: HTMLDivElement | undefined

const PATH = 'C:/novels/copy-honesty'
const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()

function project(config: Record<string, unknown> = {}) {
  useProjectStore.setState({
    currentProject: {
      id: 'copy-test',
      name: '文案测试',
      path: PATH,
      sessionLease: 'lease-copy',
      novelConfig: {
        genre: '悬疑', targetAudience: '全龄', subGenre: '', totalChapters: 100,
        wordsPerChapter: 3000, plotStructure: 'three_act', narrativePOV: 'third_limited',
        coreOutline: '', worldSetting: '', goldenFinger: '', protagonistProfile: '',
        supportingCharacters: '', globalGuidance: '', writingStyle: '', referenceWorks: '',
        bookSynopsis: '', writingLanguage: 'zh-CN',
        ...config,
      },
    },
  } as never)
}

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

describe('骨架为空时，不能说「已据此展开」', () => {
  it('空骨架 + 架构有完整版 → 文案说清「不是从这一栏展开的」', async () => {
    project({ worldSetting: '' })
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mount()

    await vi.waitFor(() => expect(host!.querySelector('[data-arch-expanded]')).not.toBeNull())
    const note = sheetRow('世界观 · 底稿').querySelector('[data-arch-expanded]')!.textContent ?? ''
    // 空栏不可能「据此展开」——这是原文案的矛盾
    expect(note).not.toContain('已据此展开')
    expect(note).toContain('不是从这一栏展开的')
    expect(note).toContain('空的')
  })

  it('骨架非空 + 架构有完整版 → 才说「已据此展开」', async () => {
    project({ worldSetting: '旧港以潮汐计时。' })
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mount()

    await vi.waitFor(() => expect(host!.querySelector('[data-arch-expanded]')).not.toBeNull())
    const note = sheetRow('世界观 · 底稿').querySelector('[data-arch-expanded]')!.textContent ?? ''
    expect(note).toContain('已据此展开')
  })

  it('核心大纲为空 + 架构有前提 → 不再劝「写下核心大纲就能继续」', async () => {
    project({ coreOutline: '' })
    coreContents('雾钟提前一刻响起，全城停摆。'.repeat(10), '')
    await mount()

    await vi.waitFor(() => expect(host!.querySelector('[data-arch-expanded]')).not.toBeNull())
    const foot = host!.querySelector('.stage-setup-outline-foot')!.textContent ?? ''
    // 架构页那份已经在用了，不该让人以为被这个空框卡住
    expect(foot).not.toContain('用一两句话说说这个故事')
    expect(foot).toContain('架构页已有故事前提')
  })
})

describe('作品简介不再承诺不存在的去向', () => {
  it('占位符不再说「留空 AI 会写一段」', async () => {
    project()
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())

    const placeholder = host!.querySelector<HTMLTextAreaElement>('#\\:r0\\:-blurb-input, textarea[aria-labelledby]')
    const allPlaceholders = [...host!.querySelectorAll('textarea')].map(t => t.placeholder).join('\n')
    // 底部「AI 补全其余设定」不含 bookSynopsis，只有点它自己的按钮才会写
    expect(allPlaceholders).not.toContain('留空的话 AI 会按上面的设定和大纲写一段')
    void placeholder
  })

  it('脚注不再说「只在发布和书架里用」', async () => {
    project()
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())

    const foot = host!.querySelector('.stage-setup-blurb .stage-setup-outline-foot')!.textContent ?? ''
    // 生产代码里没有任何地方读 bookSynopsis，也没有发布功能
    expect(foot).not.toContain('发布和书架')
    expect(foot).toContain('不参与写作')
  })
})
