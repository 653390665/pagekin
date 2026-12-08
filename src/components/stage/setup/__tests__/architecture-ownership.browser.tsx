import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

/**
 * 守「世界观拆成两种粒度」这条分工。
 *
 *   project_core 里两组列：
 *     world_setting  设定页·「世界观 · 底稿」  作者拍板，架构的输入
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
import StageArchitecture from '../../architecture/StageArchitecture'
import { useCharacterStore } from '../../../../stores/character-store'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'
import { setActiveProjectSessionContext } from '../../../../shared/project-session-context'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const invoke = vi.fn()
let root: Root | undefined
let host: HTMLDivElement | undefined

const PATH = 'C:/novels/ownership-project'
const SESSION = { projectId: 'ownership-test', projectPath: PATH, leaseId: 'lease-ownership' }

const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()
const originalCharacterState = useCharacterStore.getState()

function project(config: Record<string, unknown> = {}) {
  setActiveProjectSessionContext(SESSION)
  useCharacterStore.setState({ characters: [], dataProjectKey: PATH, loadingProjectKey: null, lastError: null })
  useProjectStore.setState({
    currentProject: {
      id: SESSION.projectId,
      name: '设定归属测试',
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

/** 架构那两列分别有什么内容。 */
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

const aiButtonByName = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')]
  .find(button => button.getAttribute('aria-label') === label)
async function mountArchitecture() {
  await act(async () => {
    root = createRoot(host!)
    root.render(<StageArchitecture projectKey={PATH} />)
  })
  await vi.waitFor(() => expect(host!.querySelector('.arch-page[data-loading], .arch-page[data-cast-loading]')).toBeNull())
}

const anchorField = (fieldKey: string) => host!.querySelector<HTMLElement>(`[data-anchor-field="${fieldKey}"]`)!

async function expandAnchor(sectionKey: 'premise' | 'worldbuilding') {
  const anchor = host!.querySelector(`[data-arch-anchor="${sectionKey}"]`)!
  const toggle = anchor.querySelector<HTMLButtonElement>('.arch-anchor-toggle')!
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    await act(async () => { toggle.click() })
  }
}

describe('单对象故事架构：作者锚点归位至架构页，设定页只留立项与写作规约', () => {
  it('设定页不再保留「世界观 · 底稿」「核心大纲」「金手指」与「角色人设与长档案」', async () => {
    project()
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    expect(host!.textContent).not.toContain('世界观 · 底稿')
    expect(host!.textContent).not.toContain('金手指')
    expect(host!.querySelector('.stage-setup-outline')).toBeNull()
    expect(host!.textContent).not.toContain('角色人设与长档案')
    expect(host!.textContent).toContain('写作规约')
  })

  it('架构页保留「世界观 · 底稿」与「核心大纲」「金手指」锚点，即使架构已生成仍可编辑与单栏生成', async () => {
    project()
    coreContents('雾钟提前一刻响起，全城停摆。'.repeat(10), '旧港的潮汐决定谁能出港。'.repeat(20))
    await mountArchitecture()

    await expandAnchor('worldbuilding')
    const worldArea = anchorField('worldSetting').querySelector<HTMLTextAreaElement>('textarea')!
    expect(worldArea.readOnly).toBe(false)
    expect(aiButtonByName('AI 生成「世界观 · 底稿」')).toBeDefined()

    await expandAnchor('premise')
    const outlineArea = anchorField('coreOutline').querySelector<HTMLTextAreaElement>('textarea')!
    expect(outlineArea.readOnly).toBe(false)
    expect(aiButtonByName('AI 生成「核心大纲」')).toBeDefined()
    expect(anchorField('goldenFinger').querySelector<HTMLTextAreaElement>('textarea')!.readOnly).toBe(false)
  })

  it('架构卡片文案坚持单对象真相源，不再提及设定页分裂说法', async () => {
    project()
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mountArchitecture()

    const premiseText = host!.querySelector('[data-section="premise"]')!.textContent ?? ''
    const worldText = host!.querySelector('[data-section="worldbuilding"]')!.textContent ?? ''
    expect(premiseText).toContain('正文与审稿均以本卡为准')
    expect(worldText).toContain('正文与审稿均以本卡为准')
    expect(premiseText).not.toContain('以设定页「核心大纲」')
    expect(worldText).not.toContain('以设定页「世界观 · 底稿」')
  })

  it('架构尚为空白时锚点默认折叠，仍可按需展开与填写', async () => {
    project({ worldSetting: '', coreOutline: '', goldenFinger: '' })
    coreContents('', '')
    await mountArchitecture()
    await expandAnchor('worldbuilding')
    const worldArea = anchorField('worldSetting').querySelector<HTMLTextAreaElement>('textarea')!
    expect(worldArea.readOnly).toBe(false)
  })
})
