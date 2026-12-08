import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

/**
 * 守「界面不说不成立的话」。
 *
 * 三条都是界面审查实测发现的——文案与行为不一致，作者照着读会被误导。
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

const PATH = 'C:/novels/copy-honesty'
const SESSION = { projectId: 'copy-test', projectPath: PATH, leaseId: 'lease-copy' }
const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()
const originalCharacterState = useCharacterStore.getState()

function project(config: Record<string, unknown> = {}) {
  setActiveProjectSessionContext(SESSION)
  useCharacterStore.setState({ characters: [], dataProjectKey: PATH, loadingProjectKey: null, lastError: null })
  useProjectStore.setState({
    currentProject: {
      id: SESSION.projectId,
      name: '文案测试',
      path: PATH,
      sessionLease: SESSION.leaseId,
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

async function mountArchitecture() {
  await act(async () => {
    root = createRoot(host!)
    root.render(<StageArchitecture projectKey={PATH} />)
  })
  await vi.waitFor(() => expect(host!.querySelector('.arch-page[data-loading], .arch-page[data-cast-loading]')).toBeNull())
}

describe('故事种子归入架构卡片后：文案不分裂、设定页只管立项与规约', () => {
  it('架构页不再出现「以设定页…为输入」分裂文案，直接提示锚点与本卡单对象真相', async () => {
    project({ worldSetting: '', coreOutline: '' })
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mountArchitecture()

    const worldSummary = host!.querySelector('[data-section="worldbuilding"] .arch-section-heading')!.textContent ?? ''
    const premiseSummary = host!.querySelector('[data-section="premise"] .arch-section-heading')!.textContent ?? ''
    expect(worldSummary).not.toContain('设定页')
    expect(premiseSummary).not.toContain('设定页')
    expect(worldSummary).toContain('世界观 · 底稿')
    expect(worldSummary).toContain('正文与审稿均以本卡为准')
  })

  it('世界观铁律有内容时：主内容为空则自动展开，已生成完整内容时默认收起并显示已填计数', async () => {
    project({ worldSetting: '旧港以潮汐计时。' })
    coreContents('', '')
    await mountArchitecture()

    const anchorEmptyMain = host!.querySelector('[data-arch-anchor="worldbuilding"]')!
    expect(anchorEmptyMain.getAttribute('data-expanded')).toBe('true')
    expect(anchorEmptyMain.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('旧港以潮汐计时。')
    expect(anchorEmptyMain.textContent).not.toContain('架构页据此展开完整版')
    expect(anchorEmptyMain.textContent).not.toContain('正文读那份')
    expect(anchorEmptyMain.textContent).toContain('核心铁律，供 AI 展开世界观时参考')

    await act(async () => root!.unmount())
    root = createRoot(host!)
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mountArchitecture()

    const anchorFilledMain = host!.querySelector('[data-arch-anchor="worldbuilding"]')!
    expect(anchorFilledMain.getAttribute('data-expanded')).toBeNull()
    expect(anchorFilledMain.querySelector('.arch-anchor-toggle')!.getAttribute('aria-expanded')).toBe('false')
    expect(anchorFilledMain.textContent).toContain('已填 1 项')
  })

  it('设定页核心大纲不再阻塞，架构页锚点默认折叠且可按需展开', async () => {
    project({ coreOutline: '' })
    coreContents('雾钟提前一刻响起，全城停摆。'.repeat(10), '')
    await mountArchitecture()

    const anchor = host!.querySelector('[data-arch-anchor="premise"]')!
    expect(anchor.querySelector('.arch-anchor-toggle')!.getAttribute('aria-expanded')).toBe('false')
    expect(anchor.textContent).not.toContain('写下核心大纲就能继续')
  })
})

describe('设定页收敛为立项与写作规约，不再内嵌核心大纲或作品简介', () => {
  it('设定页不渲染核心大纲输入框或作品简介卡片', async () => {
    project()
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())

    expect(host!.querySelector('.stage-setup-blurb')).toBeNull()
    expect(host!.querySelector('.stage-setup-outline')).toBeNull()
    expect(host!.textContent).not.toContain('发布和书架')
  })
})
