import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { useLocaleStore } from '../../../stores/locale-store'
import { useProjectStore } from '../../../stores/project-store'
import CrossChapterSearchDialog from '../CrossChapterSearchDialog'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PROJECT_PATH = 'C:\\novels\\cross-search-browser'
let root: Root | undefined
let container: HTMLDivElement | undefined
const invoke = vi.fn()
const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()

beforeEach(() => {
  invoke.mockReset()
  useLocaleStore.setState({ locale: 'en-US', initialized: true })
  useProjectStore.setState({
    currentProject: {
      id: 'proj-search',
      name: 'Search Book',
      path: PROJECT_PATH,
      sessionLease: 'lease-search',
      novelConfig: { writingLanguage: 'zh-CN', totalChapters: 3, wordsPerChapter: 2000 },
    } as never,
  })
  window.aiNovelAPI = {
    invoke,
    on: vi.fn(() => () => {}),
    once: vi.fn(),
  } as never

  container = document.createElement('div')
  container.className = 'paper-ink'
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  container?.remove()
  useProjectStore.setState(originalProjectState, true)
  useLocaleStore.setState(originalLocaleState, true)
})

describe('CrossChapterSearchDialog', () => {
  it('searches across chapters and blueprints, keeps finalized read-only, and confirms batch replace', async () => {
    let ch1Text = '林澈在北门遇见旧友。'
    invoke.mockImplementation(async (channel: string, arg1: unknown, arg2: unknown) => {
      if (channel === 'db:blueprint-get-all') {
        return [
          { chapterNumber: 1, title: '北门重逢', purpose: '引入角色', keyEvents: '林澈遇友', characters: [], relationships: [], suspenseHook: '' },
          { chapterNumber: 2, title: '定稿章节', purpose: '收尾', keyEvents: '无', characters: [], relationships: [], suspenseHook: '' },
        ]
      }
      if (channel === 'db:draft-list-all') {
        return [
          { id: 1, chapterNumber: 1, version: 1, status: 'draft', wordCount: 10, source: 'manual', createdAt: '', updatedAt: '' },
          { id: 2, chapterNumber: 2, version: 1, status: 'finalized', wordCount: 12, source: 'manual', createdAt: '', updatedAt: '' },
        ]
      }
      if (channel === 'db:draft-get-full') {
        return arg1 === 1
          ? { id: 1, chapterNumber: 1, version: 1, status: 'draft', content: ch1Text, wordCount: ch1Text.length }
          : { id: 2, chapterNumber: 2, version: 1, status: 'finalized', content: '定稿里的林澈不可改。', wordCount: 11 }
      }
      if (channel === 'db:draft-update-content' && arg1 === 1) {
        ch1Text = String(arg2)
        return { success: true }
      }
      if (channel === 'db:blueprint-upsert-many') {
        return { success: true }
      }
      return { success: true }
    })

    await act(async () => {
      root?.render(<CrossChapterSearchDialog open onOpenChange={() => {}} />)
    })

    await act(async () => {
      await page.getByLabelText('Search for').fill('林澈')
      await page.getByLabelText('Replace with').fill('沈澈')
      await page.getByRole('button', { name: 'Search', exact: true }).click()
    })

    await expect.element(page.getByText('3 items matched (2 editable)')).toBeVisible()
    await expect.element(page.getByText('Finalized (read-only)')).toBeVisible()

    await act(async () => {
      await page.getByRole('button', { name: /Replace selected \(2\)/ }).click()
    })
    await expect.element(page.getByRole('dialog', { name: 'Confirm cross-chapter replace' })).toBeVisible()
    await act(async () => {
      await page.getByRole('button', { name: 'Confirm' }).click()
    })

    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith(
      'db:draft-update-content',
      1,
      '沈澈在北门遇见旧友。',
      expect.any(Number),
      PROJECT_PATH,
      expect.objectContaining({ projectId: 'proj-search' }),
    ))
    expect(invoke).toHaveBeenCalledWith(
      'db:blueprint-upsert-many',
      [expect.objectContaining({ chapterNumber: 1, keyEvents: '沈澈遇友' })],
      PROJECT_PATH,
      expect.objectContaining({ projectId: 'proj-search' }),
    )
  })
})
