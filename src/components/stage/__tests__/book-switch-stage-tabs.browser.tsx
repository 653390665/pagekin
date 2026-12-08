import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi } from 'zustand'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import '../../../index.css'
import '../../../styles/paper-ink/index.css'
import '../stage.css'
import type { ProjectData } from '../../../shared/ipc-channels'
import { setActiveProjectSessionContext } from '../../../shared/project-session-context'
import { useCharacterStore } from '../../../stores/character-store'
import { useDraftStore } from '../../../stores/draft-store'
import { useEditorStore } from '../../../stores/editor-store'
import { useLayoutStore } from '../../../stores/layout-store'
import { useLLMStore } from '../../../stores/llm-store'
import { useLocaleStore } from '../../../stores/locale-store'
import { navigate } from '../../../stores/navigation/navigation-intents'
import { useStageStore } from '../../../stores/navigation/stage-store'
import { useProjectStore } from '../../../stores/project-store'
import StageShell from '../StageShell'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function snapshot<T>(store: StoreApi<T>): () => void {
  const state = store.getState()
  return () => store.setState(state, true)
}

const restores = [
  useCharacterStore,
  useDraftStore,
  useEditorStore,
  useLayoutStore,
  useLLMStore,
  useLocaleStore,
  useStageStore,
  useProjectStore,
].map(store => snapshot(store as StoreApi<unknown>))

function makeBook(id: string, name: string, path: string, lease: string, coreOutline = ''): ProjectData {
  return {
    id,
    name,
    path,
    sessionLease: lease,
    characterStates: '',
    createdAt: '',
    updatedAt: '',
    novelConfig: {
      writingLanguage: 'zh-CN',
      genre: '都市',
      subGenre: '',
      targetAudience: '',
      totalChapters: 12,
      wordsPerChapter: 3000,
      plotStructure: 'three_act',
      narrativePOV: 'third_limited',
      coreOutline,
      worldSetting: '',
      goldenFinger: '',
      protagonistProfile: '',
      supportingCharacters: '',
      globalGuidance: '',
      writingStyle: '',
      referenceWorks: '',
    },
  }
}

let root: Root | undefined
let host: HTMLDivElement | undefined

beforeEach(() => {
  const invoke = vi.fn(async (channel: string, ...args: unknown[]) => {
    if (channel === 'config:get') return { defaultChatModel: 'gpt-4.1' }
    if (channel === 'project:open') {
      return {
        success: true,
        project: makeBook('xiaoqi-id', '小七有话说', 'G:\\novels\\xiaoqi', 'lease-b', '小七的开书线索'),
        requestToken: args[1],
        activeProjectPath: 'G:\\novels\\xiaoqi',
        databaseRestored: true,
        dbReady: true,
      }
    }
    if (channel === 'project:recent-list') return []
    if (channel === 'db:arch-check-all') return { success: true, confirmed: { premise: true, worldbuilding: true, characters: false, outline: false } }
    if (channel === 'db:blueprint-get-all') return []
    if (channel === 'db:draft-get-all') return []
    if (channel === 'db:character-list') return []
    if (channel === 'db:arch-read') return { success: true, content: '' }
    if (channel === 'skill:list') return []
    if (channel === 'skill:list-bindings') return []
    if (channel === 'llm:providers-list') return []
    return { success: true }
  })
  Object.defineProperty(window, 'aiNovelAPI', {
    configurable: true,
    value: { invoke, on: () => () => undefined },
  })
  useLocaleStore.setState({ locale: 'zh-CN' })
  useLayoutStore.setState({ sidebarView: 'project', settingsOpen: false })
  useStageStore.setState({ work: null, spineFacts: null, focus: false, palette: null, sheet: null, closingTabId: null })
  useEditorStore.setState({ tabs: [], activeTabId: null, draftLedgers: {} })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  setActiveProjectSessionContext(null)
  for (const restore of restores) restore()
})

describe('切作品后阶段标签与内容一致性', () => {
  it('从旧作品带残留干净标签切换或重开《小七有话说》时，主区与侧栏均渲染新作品设定与各阶段，不出现跨作品拦截提示', async () => {
    const bookA = makeBook('book-a', '旧作品A', 'G:\\novels\\book-a', 'lease-a', '旧故事')
    useProjectStore.setState({ currentProject: bookA })
    setActiveProjectSessionContext({ projectId: bookA.id, leaseId: bookA.sessionLease!, projectPath: bookA.path })

    await act(async () => {
      navigate({ kind: 'stage', stage: 'setup' })
      navigate({ kind: 'stage', stage: 'architecture' })
      navigate({ kind: 'stage', stage: 'blueprint' })
      navigate({ kind: 'stage', stage: 'setup' })
    })

    // 模拟切书前渲染进程临时失焦置空（currentProject = null），但旧作品的干净标签仍留在 editorStore 中
    await act(async () => {
      useProjectStore.setState({ currentProject: null })
      setActiveProjectSessionContext(null)
    })

    await act(async () => root!.render(<StageShell theme="light" />))
    await act(async () => {
      await useProjectStore.getState().openProject('G:\\novels\\xiaoqi')
      const current = useProjectStore.getState().currentProject!
      setActiveProjectSessionContext({ projectId: current.id, leaseId: current.sessionLease!, projectPath: current.path })
    })

    await vi.waitFor(() => {
      expect(host!.textContent).toContain('小七有话说')
      expect(host!.querySelector<HTMLInputElement>('.stage-setup-name-row input')?.value).toBe('小七有话说')
    })

    expect(host!.textContent).not.toContain('这个标签属于另一部作品')
    expect(host!.textContent).not.toContain('这个标签没有可显示的页面')

    await act(async () => {
      navigate({ kind: 'stage', stage: 'architecture' })
    })
    await vi.waitFor(() => {
      expect(host!.textContent).toContain('故事的骨架')
    })
    expect(host!.textContent).not.toContain('这个标签属于另一部作品')

    await act(async () => {
      navigate({ kind: 'stage', stage: 'blueprint' })
    })
    await vi.waitFor(() => {
      expect(host!.textContent).not.toContain('这个标签属于另一部作品')
    })
  })

  it('标签路径与当前作品仅 Windows 盘符大小写和斜杠不同时，仍正常渲染《小七有话说》设定页', async () => {
    const bookB = makeBook('xiaoqi-id', '小七有话说', 'G:\\novels\\xiaoqi', 'lease-b', '小七的开书线索')
    useProjectStore.setState({ currentProject: bookB })
    setActiveProjectSessionContext({ projectId: bookB.id, leaseId: bookB.sessionLease!, projectPath: bookB.path })
    useEditorStore.setState({
      tabs: [{ id: 'config:variant', name: '设定', type: 'config', projectKey: 'g:/novels/xiaoqi', dirty: false }],
      activeTabId: 'config:variant',
    })

    await act(async () => root!.render(<StageShell theme="light" />))

    await vi.waitFor(() => {
      expect(host!.querySelector<HTMLInputElement>('.stage-setup-name-row input')?.value).toBe('小七有话说')
    })
    expect(host!.textContent).not.toContain('这个标签属于另一部作品')
    expect(host!.textContent).not.toContain('这个标签没有可显示的页面')
  })

  it('保留的另一部作品未保存标签处于激活态时，显示可关闭的跨作品安全提示而不是死胡同提示', async () => {
    const bookB = makeBook('xiaoqi-id', '小七有话说', 'G:\\novels\\xiaoqi', 'lease-b', '小七的开书线索')
    useProjectStore.setState({ currentProject: bookB })
    setActiveProjectSessionContext({ projectId: bookB.id, leaseId: bookB.sessionLease!, projectPath: bookB.path })
    useEditorStore.setState({
      tabs: [
        { id: 'world-b', name: '架构', type: 'world-building', projectKey: bookB.path, dirty: false },
        { id: 'config:foreign', name: '设定', type: 'config', projectKey: 'G:\\novels\\other', dirty: true },
      ],
      activeTabId: 'config:foreign',
    })

    await act(async () => root!.render(<StageShell theme="light" />))

    await vi.waitFor(() => {
      expect(host!.textContent).toContain('这个标签没有可显示的页面')
      expect(host!.textContent).toContain('关闭标签')
    })
    expect(host!.textContent).not.toContain('这个标签属于另一部作品，切回那部作品后再继续。')
  })
})
