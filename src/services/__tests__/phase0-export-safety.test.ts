import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { exportNovel } from '../export-service'
import { ipc } from '../ipc-client'
import { setActiveProjectSessionContext } from '../../shared/project-session-context'
import type { ProjectSessionContext } from '../../shared/ipc-channels'
import { useLocaleStore } from '../../stores/locale-store'

const projectPath = 'C:/novels/phase0-export'
const projectSession: ProjectSessionContext = {
  projectId: 'phase0-export',
  leaseId: 'lease-phase0',
  projectPath,
}
const projectSnapshot = {
  id: projectSession.projectId,
  sessionLease: projectSession.leaseId,
  path: projectPath,
  name: 'Phase0 Book',
  novelConfig: {
    genre: '',
    targetAudience: '',
    writingLanguage: 'zh-CN' as const,
  },
}

vi.mock('../ipc-client', () => ({
  ipc: {
    invoke: vi.fn(),
    invokeWithProjectSession: vi.fn(),
  },
}))

vi.mock('../../stores/project-store', () => ({
  useProjectStore: {
    getState: vi.fn(() => ({ currentProject: projectSnapshot })),
  },
}))

vi.mock('../../stores/workflow-store', () => ({
  useWorkflowStore: {
    getState: vi.fn(() => ({ addLog: vi.fn() })),
  },
}))

describe('Phase 0 export fixes (F3, F4, G6)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useLocaleStore.setState({ interfaceLocale: 'zh-CN', locale: 'zh-CN' })
    setActiveProjectSessionContext(projectSession)
  })

  afterEach(() => {
    setActiveProjectSessionContext(null)
  })

  it('zero-pads split-md chapter files at >= 10 chapters and writes 000_outline.md when includeOutline is enabled', async () => {
    const drafts = Array.from({ length: 10 }, (_, idx) => ({
      draftId: idx + 1,
      chapterNumber: idx + 1,
      version: 1,
      title: `Chapter ${idx + 1}`,
      content: `Body ${idx + 1}`,
      finalizationId: `fin-${idx + 1}`,
      contentHash: 'a'.repeat(64),
    }))
    vi.mocked(ipc.invokeWithProjectSession).mockImplementation((async (_session: ProjectSessionContext, channel: string) => {
      if (channel === 'db:draft-export-snapshot') return drafts
      if (channel === 'db:project-core-get') return { synopsis: '主线大纲第一卷' }
      if (channel === 'db:draft-export-authority-current') return true
      return undefined
    }) as never)
    vi.mocked(ipc.invoke).mockResolvedValue({ success: true })

    await expect(exportNovel(
      { format: 'split-md', grantId: 'export-grant', includeOutline: true },
      projectSnapshot,
      projectSession,
    )).resolves.toMatchObject({ success: true })

    const writtenPaths = vi.mocked(ipc.invoke).mock.calls
      .filter(([channel]) => channel === 'fs:grant-write-file')
      .map(([, , relativePath]) => String(relativePath).split('/').pop())

    expect(writtenPaths).toEqual([
      '000_outline.md',
      'chapter_01.md',
      'chapter_02.md',
      'chapter_03.md',
      'chapter_04.md',
      'chapter_05.md',
      'chapter_06.md',
      'chapter_07.md',
      'chapter_08.md',
      'chapter_09.md',
      'chapter_10.md',
    ])
  })

  it('includes outline in txt export, keeps inline dashes, and omits empty metadata line in merged-md', async () => {
    const drafts = [{
      draftId: 1,
      chapterNumber: 1,
      version: 1,
      title: '雪夜',
      content: '他停下来---没有回头。\n\n---\n\n后半段。',
      finalizationId: 'fin-1',
      contentHash: 'a'.repeat(64),
    }]
    vi.mocked(ipc.invokeWithProjectSession).mockImplementation((async (_session: ProjectSessionContext, channel: string) => {
      if (channel === 'db:draft-export-snapshot') return drafts
      if (channel === 'db:project-core-get') return { synopsis: '故事大纲内容' }
      if (channel === 'db:draft-export-authority-current') return true
      return undefined
    }) as never)
    vi.mocked(ipc.invoke).mockResolvedValue({ success: true })

    await exportNovel(
      { format: 'txt', grantId: 'export-grant', includeOutline: true },
      projectSnapshot,
      projectSession,
    )
    const txtCall = vi.mocked(ipc.invoke).mock.calls.find(([channel, , name]) => channel === 'fs:grant-write-file' && name === 'Phase0 Book.txt')
    expect(txtCall?.[3]).toContain('故事大纲内容')
    expect(txtCall?.[3]).toContain('他停下来---没有回头。')
    expect(txtCall?.[3]).not.toMatch(/^\s*---\s*$/m)

    await exportNovel(
      { format: 'merged-md', grantId: 'export-grant', includeOutline: false },
      projectSnapshot,
      projectSession,
    )
    const mdCall = vi.mocked(ipc.invoke).mock.calls.find(([channel, , name]) => channel === 'fs:grant-write-file' && name === 'Phase0 Book.md')
    expect(mdCall?.[3]).not.toContain('>  · ')
  })
})
