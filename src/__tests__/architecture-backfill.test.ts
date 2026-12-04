import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { ProjectSessionContext } from '../shared/ipc-channels'

/**
 * 守「架构产物**不再**回填到设定页」。
 *
 * 原来这里回填，规则是「只填空缺」——听起来安全，实际制造了一个
 * 查不清的状态：
 *
 *   1. 作者空着设定页的世界观
 *   2. 架构生成 → 写进 worldbuilding
 *   3. 回填 → 把架构那份抄进 worldSetting
 *
 * 于是设定页那一栏「有内容」了，但那不是作者写的，是 AI 抄回来的。
 * 两栏长得一样，作者分不清哪句是自己拍的板、哪句是 AI 的展开；
 * 想改骨架时改的其实是 AI 的产物，想重新展开时手里已经没有最初的骨架。
 *
 * 更糟的是正文只认架构版，被抄过去的那份永远用不上——它只是让作者
 * 误以为有效。
 *
 * 现在两栏各自独立：
 *   设定页·世界观骨架 = 作者拍板，架构的输入
 *   架构页·世界观完整版 = AI 展开，正文用这份
 *
 * 这个测试的作用是：哪天有人把回填加回去，这里会红。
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

describe('架构产物不回填到设定页', () => {
  beforeEach(() => {
    invokeWithProjectSession.mockReset()
  })

  it('设定页那栏为空时也不回填', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')

    const result = await backfillArchitectureToConfig(session, 'premise', '## 一句话前提\n一个外卖员能看见死期。')

    expect(result.filled).toEqual([])
    // 关键：一次 IPC 都不该发——回填整个机制已经废掉
    expect(invokeWithProjectSession).not.toHaveBeenCalled()
  })

  it('世界观同样不回填（骨架必须留在作者手里）', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')

    const result = await backfillArchitectureToConfig(session, 'worldbuilding', '世界观正文')
    expect(result.filled).toEqual([])
    expect(invokeWithProjectSession).not.toHaveBeenCalled()
  })

  it('任何架构节都不回填', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')

    for (const key of ['premise', 'charactersArch', 'worldbuilding', 'synopsis']) {
      expect((await backfillArchitectureToConfig(session, key, '内容')).filled).toEqual([])
    }
    expect(invokeWithProjectSession).not.toHaveBeenCalled()
  })

  it('内容为空时不回填', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')
    expect((await backfillArchitectureToConfig(session, 'premise', '   ')).filled).toEqual([])
    expect(invokeWithProjectSession).not.toHaveBeenCalled()
  })

  it('即使底层读库失败也不抛错（返回值恒为空）', async () => {
    const { backfillArchitectureToConfig } = await import('../services/workflows/architecture-backfill')
    invokeWithProjectSession.mockRejectedValueOnce(new Error('db locked'))
    await expect(backfillArchitectureToConfig(session, 'premise', '正文')).resolves.toEqual({ filled: [], skipped: [] })
  })
})
