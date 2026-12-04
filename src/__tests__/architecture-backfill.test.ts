import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { ProjectSessionContext } from '../shared/ipc-channels'

/**
 * 守「架构 → 设定」回填的两条规则：
 *   1. 设定页那一栏**为空** → 填进去
 *   2. 设定页那一栏**已有作者内容** → 一个字都不动
 *
 * 第二条是重点：作者手写的骨架比 AI 的长文更该保留。
 * 如果哪天有人把这里改成「总是覆盖」，作者在设定页写的东西会静默消失。
 */

const invokeWithProjectSession = vi.fn()

vi.mock('../services/ipc-client', () => ({
  ipc: { invokeWithProjectSession },
}))

const session: ProjectSessionContext = {
  projectId: 'p1',
  projectPath: 'C:/novels/p1',
  leaseId: 'l1',
}

describe('架构产物回填到设定页', () => {
  beforeEach(() => {
    invokeWithProjectSession.mockReset()
  })

  it('设定页那栏为空时回填', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')

    invokeWithProjectSession
      // 第一次读：coreOutline 为空
      .mockResolvedValueOnce({ coreOutline: '' })
      // 第二次写
      .mockResolvedValueOnce({ success: true })

    const result = await backfillArchitectureToConfig(session, 'premise', '## 一句话前提\n一个外卖员能看见死期。')

    expect(result.filled).toEqual(['coreOutline'])
    expect(result.skipped).toEqual([])
    expect(invokeWithProjectSession).toHaveBeenLastCalledWith(
      session,
      'db:project-core-update',
      { coreOutline: '## 一句话前提\n一个外卖员能看见死期。' },
      session.projectPath,
    )
  })

  it('设定页那栏已有作者内容时不覆盖', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')

    invokeWithProjectSession.mockResolvedValueOnce({ coreOutline: '作者自己写的核心大纲' })

    const result = await backfillArchitectureToConfig(session, 'premise', '## AI 生成的前提')

    expect(result.skipped).toEqual(['coreOutline'])
    expect(result.filled).toEqual([])
    // 关键：只读了一次，**没有写**
    expect(invokeWithProjectSession).toHaveBeenCalledTimes(1)
  })

  it('世界观同样只填空缺', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')

    invokeWithProjectSession
      .mockResolvedValueOnce({ worldSetting: '' })
      .mockResolvedValueOnce({ success: true })

    const result = await backfillArchitectureToConfig(session, 'worldbuilding', '世界观正文')
    expect(result.filled).toEqual(['worldSetting'])
  })

  it('不映射 synopsis / charactersArch（粒度不同，回填会覆盖作者内容）', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')

    expect((await backfillArchitectureToConfig(session, 'synopsis', '分卷主线')).filled).toEqual([])
    expect((await backfillArchitectureToConfig(session, 'charactersArch', '角色名单')).filled).toEqual([])
    expect(invokeWithProjectSession).not.toHaveBeenCalled()
  })

  it('内容为空时不回填', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')
    expect((await backfillArchitectureToConfig(session, 'premise', '   ')).filled).toEqual([])
    expect(invokeWithProjectSession).not.toHaveBeenCalled()
  })

  it('读取失败不抛错（回填只是顺带）', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')
    invokeWithProjectSession.mockRejectedValueOnce(new Error('db locked'))
    await expect(backfillArchitectureToConfig(session, 'premise', '正文')).resolves.toEqual({ filled: [], skipped: [] })
  })
})
