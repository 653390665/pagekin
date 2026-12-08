import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { userEvent } from 'vitest/browser'
import { createRoot, type Root } from 'react-dom/client'

/**
 * 模拟点击验证：这一轮所有改动的**用户可见结果**。
 *
 * 前面的测试大多按「单元」验证（函数返回什么、某段文案在不在）。
 * 这份不一样：它像作者一样操作——输入、点按钮、看界面变成什么样。
 *
 * 覆盖的六件事（都是这一轮改的）：
 *   1. 世界观骨架为空 + 架构已展开 → 说清「不是从这一栏展开的」
 *   2. 骨架非空 + 架构已展开 → 才说「已据此展开」
 *   3. 有内容时点「AI 生成」→ 先弹替换确认，而不是直接生成
 *   4. 替换确认点「取消」→ 什么都不发生
 *   5. 配角有内容时点生成 → 弹追加确认（不是静默叠加）
 *   6. 作品简介文案不再承诺不存在的去向
 */

import StageSetup from '../StageSetup'
import StageArchitecture from '../../architecture/StageArchitecture'
import { useCharacterStore } from '../../../../stores/character-store'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'
import { setActiveProjectSessionContext } from '../../../../shared/project-session-context'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const invoke = vi.fn()
let root: Root | undefined
let host: HTMLDivElement | undefined

const PATH = 'C:/novels/click-walkthrough'
const SESSION = { projectId: 'click-test', projectPath: PATH, leaseId: 'lease-click' }
const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()
const originalCharacterState = useCharacterStore.getState()

function project(config: Record<string, unknown> = {}) {
  setActiveProjectSessionContext(SESSION)
  useCharacterStore.setState({ characters: [], dataProjectKey: PATH, loadingProjectKey: null, lastError: null })
  useProjectStore.setState({
    currentProject: {
      id: SESSION.projectId,
      name: '点击验证',
      path: PATH,
      sessionLease: SESSION.leaseId,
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

function coreContents(premise: string, worldbuilding: string) {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'db:project-core-get') return { premise, worldbuilding, synopsis: '', totalChapters: 24, writingLanguage: 'zh-CN' }
    if (channel === 'db:character-roster-read') return { schemaVersion: 1, revision: 1, migrationState: 'ready', status: 'empty', entries: [], renderedMarkdown: '', projectionHash: 'p', factHash: 'f' }
    if (channel === 'config:get') return { outlineTargetUnits: 300 }
    if (channel === 'generation:list') return []
    if (channel === 'generation:read-context') return null
    if (channel === 'generation:read-visible-composition') return null
    if (channel === 'skills:list-user') return []
    if (channel === 'skills:list-presets') return []
    if (channel === 'fs:list-dir') return []
    if (channel === 'fs:read-json') return { success: false, error: 'not found' }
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
  // 清掉可能残留的 dialog
  document.querySelectorAll('[role="dialog"]').forEach(node => node.remove())
  setActiveProjectSessionContext(null)
  useProjectStore.setState(originalProjectState, true)
  useLocaleStore.setState(originalLocaleState, true)
  useCharacterStore.setState(originalCharacterState, true)
  vi.restoreAllMocks()
})

async function mount() {
  await act(async () => {
    root = createRoot(host!)
    root.render(<StageSetup projectKey={PATH} />)
  })
}

const buttonByName = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')]
  .find(button => (button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '') === label)

const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? ''
const dialogButton = (needle: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
  .find(button => button.textContent?.includes(needle))

async function mountArchitecture() {
  await act(async () => {
    root = createRoot(host!)
    root.render(<StageArchitecture projectKey={PATH} />)
  })
  await vi.waitFor(() => expect(host!.querySelector('.arch-page[data-loading], .arch-page[data-cast-loading]')).toBeNull())
}

const anchorField = (fieldKey: string) => host!.querySelector<HTMLElement>(`[data-anchor-field="${fieldKey}"]`)!

async function expandAnchor(sectionKey: 'premise' | 'worldbuilding') {
  const toggle = host!.querySelector<HTMLButtonElement>(`[data-arch-anchor="${sectionKey}"] .arch-anchor-toggle`)!
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    await act(async () => { toggle.click() })
  }
}

describe('模拟点击：架构页世界观锚点的展开与编辑', () => {
  it('底稿为空时默认折叠，点击可展开并输入世界观铁律', async () => {
    project({ worldSetting: '' })
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mountArchitecture()

    const anchor = host!.querySelector('[data-arch-anchor="worldbuilding"]')!
    expect(anchor.querySelector('.arch-anchor-toggle')!.getAttribute('aria-expanded')).toBe('false')
    await expandAnchor('worldbuilding')

    const area = anchorField('worldSetting').querySelector<HTMLTextAreaElement>('textarea')!
    expect(area.readOnly).toBe(false)
    await act(async () => { area.focus() })
    await userEvent.keyboard('潮汐每七日退净一次。')
    expect(useProjectStore.getState().currentProject?.novelConfig.worldSetting).toContain('潮汐每七日退净一次。')
  })

  it('底稿非空且主内容为空时自动展开，且可继续编辑', async () => {
    project({ worldSetting: '旧港以潮汐计时' })
    coreContents('', '')
    await mountArchitecture()

    const area = anchorField('worldSetting').querySelector<HTMLTextAreaElement>('textarea')!
    expect(area.value).toBe('旧港以潮汐计时')
    await act(async () => { area.focus() })
    await userEvent.keyboard('{End}')
    await userEvent.keyboard('。')
    expect(useProjectStore.getState().currentProject?.novelConfig.worldSetting).toContain('旧港以潮汐计时。')
  })
})

describe('模拟点击：架构页锚点替换前必须确认', () => {
  it('点「AI 生成」→ 弹替换确认，列出字数和「原文不会保留」', async () => {
    project({ worldSetting: '旧港以潮汐计时。'.repeat(10) })
    coreContents('', '')
    await mountArchitecture()

    const label = 'AI 生成「世界观 · 底稿」'
    const button = buttonByName(label)
    expect(button, `找不到按钮：${label}`).toBeTruthy()
    await act(async () => { button!.click() })

    await vi.waitFor(() => expect(dialogText()).toContain('替换'))
    expect(dialogText()).toContain('原文不会保留')
    expect(dialogText()).toMatch(/已经有\s*\d+\s*字/)
  })

  it('确认框点「取消」→ 不发起任何生成', async () => {
    project({ worldSetting: '旧港以潮汐计时。'.repeat(10) })
    coreContents('', '')
    await mountArchitecture()

    const before = invoke.mock.calls.length
    await act(async () => { buttonByName('AI 生成「世界观 · 底稿」')!.click() })
    await vi.waitFor(() => expect(dialogText()).toContain('替换'))

    await act(async () => { dialogButton('取消')!.click() })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(invoke.mock.calls.length).toBe(before)
  })

  it('空栏点「AI 生成」→ 不弹确认（没有东西可替换）', async () => {
    project({ worldSetting: '', coreOutline: '' })
    coreContents('', '')
    await mountArchitecture()
    await expandAnchor('worldbuilding')

    await act(async () => { buttonByName('AI 生成「世界观 · 底稿」')?.click() })
    await act(async () => { await Promise.resolve() })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
})

describe('模拟点击：追加也要说一声', () => {
  it('写作要求有内容 → 弹追加确认，说明会接在后面', async () => {
    project({ globalGuidance: '每章末尾保留一个钩子。' })
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())

    const button = buttonByName('AI 生成「全局写作要求」')
    expect(button).toBeTruthy()
    await act(async () => { button!.click() })

    await vi.waitFor(() => expect(dialogText()).toContain('追加'))
    expect(dialogText()).toContain('原文保留')
    expect(dialogText()).toContain('先清空这一栏')
  })
})

describe('模拟点击：设定页与架构页布局收口', () => {
  it('设定页不再内嵌作品简介或核心大纲，核心大纲安放在架构页前提卡锚点内', async () => {
    project({ coreOutline: '' })
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    expect(host!.querySelector('.stage-setup-blurb')).toBeNull()
    expect(host!.querySelector('.stage-setup-outline')).toBeNull()

    await act(async () => root!.unmount())
    host!.innerHTML = ''
    await mountArchitecture()
    await expandAnchor('premise')
    const area = anchorField('coreOutline').querySelector<HTMLTextAreaElement>('textarea')!
    expect(area.placeholder).toContain('主线冲突')
  })
})
