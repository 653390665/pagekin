import { beforeEach, describe, expect, it, vi } from 'vitest'

import { assertIsolatedVitestAppData } from '../../../test/setup-locale'
import { useProjectStore } from '../project-store'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('../../services/ipc-client', () => ({
  ipc: { invoke, invokeWithProjectSession: vi.fn() },
}))

beforeEach(() => {
  invoke.mockReset()
  useProjectStore.setState({ recentProjects: [], recentProjectsLoaded: false, recentProjectsLoading: false })
})

describe('最近项目是否已读到', () => {
  it('读到列表（包括空列表）后才算读过', async () => {
    invoke.mockResolvedValueOnce([])
    expect(useProjectStore.getState().recentProjectsLoaded).toBe(false)
    await useProjectStore.getState().loadRecentProjects()
    expect(useProjectStore.getState()).toMatchObject({ recentProjects: [], recentProjectsLoaded: true })
  })

  it('读取失败也算读过，书房不会一直停在等待里', async () => {
    invoke.mockRejectedValueOnce(new Error('IPC 不可用'))
    await expect(useProjectStore.getState().loadRecentProjects()).rejects.toThrow('IPC 不可用')
    expect(useProjectStore.getState().recentProjectsLoaded).toBe(true)
  })

  it('被更新的一次读取取代时，旧请求的失败不改状态', async () => {
    let rejectFirst: (error: Error) => void = () => undefined
    invoke.mockReturnValueOnce(new Promise((_, reject) => { rejectFirst = reject }))
    invoke.mockReturnValueOnce(new Promise(() => undefined))
    const first = useProjectStore.getState().loadRecentProjects()
    expect(useProjectStore.getState().recentProjectsLoading).toBe(true)
    void useProjectStore.getState().loadRecentProjects()
    rejectFirst(new Error('过期'))
    await expect(first).rejects.toThrow('过期')
    expect(useProjectStore.getState().recentProjectsLoaded).toBe(false)
    expect(useProjectStore.getState().recentProjectsLoading).toBe(true)
  })

  it('Vitest 隔离护栏拒绝把 AI_NOVEL_APP_DATA_HOME 指向真实用户目录', () => {
    vi.stubEnv('AI_NOVEL_APP_DATA_HOME', 'C:\\Users\\1\\AppData\\Roaming\\ai-novel-writer-data')
    try {
      expect(() => assertIsolatedVitestAppData()).toThrow('VITEST_REAL_APP_DATA_FORBIDDEN')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
