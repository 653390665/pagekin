import type { ProjectSessionContext } from '../../shared/ipc-channels'
import { ipc } from '../ipc-client'

/**
 * 架构页生成完，把产物回填到「设定」页对应的**空**字段。
 *
 * 为什么需要这一步：两个页面各存一份，但没有任何同步。
 *
 *   project_core 表里这些列是**刻意分开**的：
 *     core_outline        作者配置的核心大纲（独立于推演摘要）
 *     premise             故事前提（架构产物）
 *     world_setting       作者配置的世界设定（独立于架构世界观）
 *     worldbuilding       世界观（架构产物）
 *
 *   分开的好处是作者手写的骨架不会被 AI 覆盖。
 *   坏处是：架构页生成完，设定页那几栏还是空的，作者以为没生效；
 *   而正文生成时两个字段都读——如果两边都有内容，模型会收到两份矛盾的设定。
 *
 * 所以这里做**只填空缺**的回填：
 *   - 设定页那一栏已有作者内容 → 一个字都不动
 *   - 设定页那一栏为空          → 把架构产物填进去
 *
 * "只有一个真来源"和"不覆盖作者手写"两个目标因此同时成立。
 */

/**
 * 架构产物 → 设定字段。
 *
 * 键是 `ProjectCoreData` 里的**驼峰字段名**（`db:project-core-get` 返回的就是它）。
 * 只映射确实同义的两组：
 *   premise       → coreOutline    都是"这本书讲什么"的浓缩
 *   worldbuilding → worldSetting   一字不差的重名
 *
 * 不映射 synopsis：它是分卷主线，而 coreOutline 是"开局困境 + 目标 + 危机"，
 * 粒度不同，强行回填会把作者写的短大纲替换成更长的版本。
 *
 * 不映射 charactersArch：它是一张名单（slotId/name/role/relations），
 * 而 protagonistProfile / supportingCharacters 是自由文本档案，形状不同。
 */
const ARCH_TO_CONFIG: Readonly<Record<string, string | undefined>> = {
  premise: 'coreOutline',
  worldbuilding: 'worldSetting',
}

export interface ArchitectureBackfillResult {
  /** 实际填进去的设定字段 */
  filled: string[]
  /** 因为已有作者内容而跳过的字段 */
  skipped: string[]
}

/**
 * 回填一个架构产物到设定页。
 *
 * 失败不抛错：产物已经写进架构那一列了，回填只是顺带，
 * 不该因为它让整次生成报失败。
 */
export async function backfillArchitectureToConfig(
  projectSession: ProjectSessionContext,
  archKey: string,
  content: string,
): Promise<ArchitectureBackfillResult> {
  const result: ArchitectureBackfillResult = { filled: [], skipped: [] }
  const target = ARCH_TO_CONFIG[archKey]
  if (!target) return result

  const text = content.trim()
  if (!text) return result

  let current: unknown
  try {
    const read = await ipc.invokeWithProjectSession(
      projectSession,
      'db:project-core-get',
      projectSession.projectPath,
    )
    // 这个通道直接返回数据对象，不像 update 那样包一层 { success }。
    current = (read as unknown as Record<string, unknown> | undefined)?.[target]
  } catch {
    return result
  }

  const currentText = typeof current === 'string' ? current.trim() : ''
  if (currentText) {
    // 作者已经写过这一栏：不动。他的骨架比 AI 的长文更该保留。
    result.skipped.push(target)
    return result
  }

  try {
    const updated = await ipc.invokeWithProjectSession(
      projectSession,
      'db:project-core-update',
      { [target]: text },
      projectSession.projectPath,
    )
    if (updated.success) result.filled.push(target)
  } catch {
    // 同上：回填失败不改变生成结果。
  }
  return result
}
