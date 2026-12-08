import { afterEach, describe, expect, it, vi } from 'vitest'
import { useEditorStore } from '../../stores/editor-store'
import { formatResourceUri } from '../../shared/project-paths'
import {
  findLiteralMatchOffsets,
  replaceCrossChapterMatches,
  replaceLiteralText,
  searchCrossChapterProject,
} from '../cross-chapter-search'

const PROJECT_PATH = 'C:\\novels\\search-book'
const SESSION = { projectId: 'book-1', leaseId: 'lease-1', projectPath: PROJECT_PATH }
const originalEditorState = useEditorStore.getState()

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  useEditorStore.setState(originalEditorState, true)
})

describe('cross-chapter-search', () => {
  it('replaces literal text safely even when replacement contains $& or $1 sequences', () => {
    const { replacedText, count } = replaceLiteralText('林轩看向林轩，点头。', '林轩', '$&林澈', true)
    expect(count).toBe(2)
    expect(replacedText).toBe('$&林澈看向$&林澈，点头。')
    expect(findLiteralMatchOffsets('Abc abc ABC', 'abc', false)).toEqual([0, 4, 8])
    expect(findLiteralMatchOffsets('Abc abc ABC', 'abc', true)).toEqual([4])
  })

  it('searches open tabs, stored drafts, and blueprints while flagging finalized chapters read-only', async () => {
    const ch1Uri = formatResourceUri({ kind: 'draft', id: 101 })
    useEditorStore.setState({
      tabs: [{
        id: ch1Uri,
        type: 'chapter',
        title: '第1章',
        filePath: ch1Uri,
        draftId: 101,
        projectKey: PROJECT_PATH,
        content: '苏晚走进旧港码头，苏晚停住脚步。',
        dirty: true,
        contentRevision: 2,
      } as never],
    })
    const invoke = vi.fn(async (channel: string, ...args: unknown[]): Promise<unknown> => {
      const arg1 = args[0]
      if (channel === 'db:blueprint-get-all') {
        return [
          { chapterNumber: 1, title: '旧港重逢', purpose: '苏晚现身', keyEvents: '测试', characters: [], relationships: [], suspenseHook: '' },
          { chapterNumber: 2, title: '雾夜追查', purpose: '追踪', keyEvents: '线人失踪', characters: [], relationships: [], suspenseHook: '' },
        ]
      }
      if (channel === 'db:draft-list-all') {
        return [
          { id: 101, chapterNumber: 1, version: 1, status: 'draft', wordCount: 16, source: 'manual', createdAt: '', updatedAt: '' },
          { id: 102, chapterNumber: 2, version: 1, status: 'finalized', wordCount: 12, source: 'manual', createdAt: '', updatedAt: '' },
        ]
      }
      if (channel === 'db:draft-get-full' && arg1 === 102) {
        return { id: 102, chapterNumber: 2, version: 1, status: 'finalized', content: '定稿中的苏晚名字不可替换。', wordCount: 13 }
      }
      throw new Error(`unexpected ${channel}`)
    })
    vi.stubGlobal('window', { aiNovelAPI: { invoke, on: vi.fn(() => () => {}), once: vi.fn() } })

    const hits = await searchCrossChapterProject({ projectSession: SESSION, query: '苏晚', scope: 'all' })
    expect(hits).toHaveLength(3)
    expect(hits[0]).toMatchObject({ kind: 'blueprint', chapterNumber: 1, field: 'purpose', readOnly: false, matchCount: 1 })
    expect(hits[1]).toMatchObject({ kind: 'draft', chapterNumber: 1, readOnly: false, matchCount: 2 })
    expect(hits[2]).toMatchObject({ kind: 'draft', chapterNumber: 2, readOnly: true, matchCount: 1 })

    const updatedDrafts: Array<[number, string, number]> = []
    const updatedBlueprints: unknown[] = []
    invoke.mockImplementation(async (channel: string, ...args: unknown[]): Promise<unknown> => {
      const [a, b, c] = args
      if (channel === 'db:draft-update-content') {
        updatedDrafts.push([a as number, b as string, c as number])
        return { success: true }
      }
      if (channel === 'db:blueprint-upsert-many') {
        updatedBlueprints.push(...(a as unknown[]))
        return { success: true }
      }
      throw new Error(`unexpected ${channel}`)
    })

    const result = await replaceCrossChapterMatches({
      projectSession: SESSION,
      hits,
      selectedKeys: new Set(hits.map(hit => hit.key)),
      query: '苏晚',
      replacement: '沈清梧',
    })
    expect(result).toMatchObject({
      replacedItems: 2,
      replacedChapters: [1],
      totalReplacements: 3,
      skippedReadOnly: 1,
      errors: [],
    })
    expect(updatedDrafts).toHaveLength(1)
    expect(updatedDrafts[0]?.[0]).toBe(101)
    expect(updatedDrafts[0]?.[1]).toBe('沈清梧走进旧港码头，沈清梧停住脚步。')
    expect(updatedBlueprints).toHaveLength(1)
    expect(useEditorStore.getState().tabs[0]?.content).toBe('沈清梧走进旧港码头，沈清梧停住脚步。')
    expect(useEditorStore.getState().tabs[0]?.dirty).toBe(false)
  })
})
