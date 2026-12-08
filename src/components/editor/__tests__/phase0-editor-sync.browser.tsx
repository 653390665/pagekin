import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { userEvent } from 'vitest/browser'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import CodeMirrorEditor from '../CodeMirrorEditor'
import ChapterPlan from '../../stage/chapter/ChapterPlan'
import { clearCachedEditorSessionStates } from '../editor-state-cache'
import { useProjectStore } from '../../../stores/project-store'
import { useDraftStore } from '../../../stores/draft-store'
import { useEditorStore } from '../../../stores/editor-store'
import { useLocaleStore } from '../../../stores/locale-store'
import { useStageStore } from '../../../stores/navigation/stage-store'
import { setActiveProjectSessionContext } from '../../../shared/project-session-context'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  clearCachedEditorSessionStates()
  container = document.createElement('div')
  container.style.cssText = 'height:400px;width:700px'
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  clearCachedEditorSessionStates()
  Reflect.deleteProperty(window, 'aiNovelAPI')
  setActiveProjectSessionContext(null)
})

describe('Phase 0 editor and blank draft safety (G1, A2, E1)', () => {
  it('syncs CodeMirror view and onSave payload when content reverts back to initial value A (G1)', async () => {
    const onSave = vi.fn()
    let latest = '初始文本A'
    await act(async () => root.render(
      <CodeMirrorEditor
        content="初始文本A"
        contentSyncKey={0}
        onChange={val => { latest = val }}
        onSave={onSave}
      />,
    ))

    const editorEl = container.querySelector('.cm-editor') as HTMLElement
    const view = EditorView.findFromDOM(editorEl)!
    await act(async () => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '临时修改B' } })
    })
    expect(latest).toBe('临时修改B')

    await act(async () => root.render(
      <CodeMirrorEditor
        content="初始文本A"
        contentSyncKey={1}
        onChange={val => { latest = val }}
        onSave={onSave}
      />,
    ))

    expect(view.state.doc.toString()).toBe('初始文本A')
    const wrapper = container.querySelector('[tabindex]') ?? view.contentDOM
    await act(async () => {
      wrapper.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    expect(onSave).toHaveBeenCalledWith('初始文本A')
  })

  it('preserves undo history when unmounting and remounting with stateCacheKey (A2)', async () => {
    await act(async () => root.render(
      <CodeMirrorEditor
        key="tab-a"
        stateCacheKey="tab-a"
        content="初始"
      />,
    ))
    let view = EditorView.findFromDOM(container.querySelector('.cm-editor')!)!
    await act(async () => {
      view.dispatch({ changes: { from: 2, insert: '后续' } })
    })
    expect(view.state.doc.toString()).toBe('初始后续')

    await act(async () => root.render(
      <CodeMirrorEditor
        key="tab-b"
        stateCacheKey="tab-b"
        content="另一标签"
      />,
    ))
    expect(EditorView.findFromDOM(container.querySelector('.cm-editor')!)?.state.doc.toString()).toBe('另一标签')

    await act(async () => root.render(
      <CodeMirrorEditor
        key="tab-a"
        stateCacheKey="tab-a"
        content="初始后续"
      />,
    ))
    view = EditorView.findFromDOM(container.querySelector('.cm-editor')!)!
    expect(view.state.doc.toString()).toBe('初始后续')
    await act(async () => { view.focus() })
    await act(async () => { await userEvent.keyboard('{Control>}z{/Control}') })
    expect(view.state.doc.toString()).toBe('初始')
  })

  it('allows creating a manual blank draft directly from ChapterPlan (E1)', async () => {
    const session = { projectId: 'p-e1', leaseId: 'lease-e1', projectPath: 'C:/novels/p-e1' }
    setActiveProjectSessionContext(session)
    useLocaleStore.setState({ locale: 'zh-CN', interfaceLocale: 'zh-CN' })
    useProjectStore.setState({
      currentProject: {
        id: session.projectId,
        sessionLease: session.leaseId,
        path: session.projectPath,
        name: '手动起草测试',
        novelConfig: {
          genre: '', subGenre: '', targetAudience: '', totalChapters: 3, wordsPerChapter: 2000,
          plotStructure: 'three_act', narrativePOV: 'third_limited', coreOutline: '', worldSetting: '',
          goldenFinger: '', protagonistProfile: '', supportingCharacters: '', globalGuidance: '',
        },
        characterStates: '', createdAt: '', updatedAt: '',
      },
    })
    useDraftStore.setState({ draftsByChapter: {}, dataProjectSession: session, loading: false })
    useStageStore.setState({ work: { session, architecture: {}, blueprints: [] } })

    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'db:blueprint-get-all') return []
      if (channel === 'db:incomplete-deletion-list') return { success: true, operations: [] }
      if (channel === 'chapter:list-incomplete-deletions') return { success: true, operations: [] }
      if (channel === 'db:draft-next-version') return 1
      if (channel === 'db:draft-create') return { success: true, id: 77 }
      if (channel === 'db:draft-list') return [{ id: 77, chapterNumber: 2, version: 1, status: 'draft', source: 'write', wordCount: 0, createdAt: '', updatedAt: '' }]
      if (channel === 'db:draft-get-full') return { content: '' }
      return undefined
    })
    Object.defineProperty(window, 'aiNovelAPI', {
      configurable: true,
      value: { invoke, on: () => () => undefined, once: () => undefined, send: () => undefined },
    })

    const tab = { id: 'plan-2', name: '第2章', type: 'chapter' as const, projectKey: session.projectPath, chapterNumber: 2 }
    useEditorStore.setState({ tabs: [tab], activeTabId: tab.id })

    await act(async () => root.render(<ChapterPlan tab={tab} chapterNumber={2} projectKey={session.projectPath} />))
    const blankBtn = [...container.querySelectorAll('button')].find(btn => btn.textContent?.includes('自己起草'))
    expect(blankBtn).toBeTruthy()
    await act(async () => blankBtn!.click())

    expect(invoke).toHaveBeenCalledWith('db:draft-create', {
      chapterNumber: 2,
      version: 1,
      source: 'write',
      content: '',
      wordCount: 0,
    }, session.projectPath, session)
  })
})
