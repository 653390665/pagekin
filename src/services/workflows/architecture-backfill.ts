/**
 * 架构产物**不再回填**到设定页。
 *
 * 为什么把这段逻辑废掉：
 *
 * 原来架构生成完，会做一次「只填空缺」的回填：
 *   premise       → coreOutline
 *   worldbuilding → worldSetting
 *
 * 「只填空缺」听起来安全，实际制造了一个查不清的状态：
 *
 *   1. 作者空着设定页的世界观
 *   2. 架构生成 → 写进 worldbuilding
 *   3. 回填 → 把架构那份抄进 worldSetting
 *
 * 于是设定页那一栏「有内容」了，但那不是作者写的，是 AI 抄回来的。
 * 界面上两栏长得一样，作者分不清哪句是自己拍的板、哪句是 AI 的展开。
 * 想改骨架时，改的其实是 AI 的产物；想重新展开时，手里已经没有最初的骨架了。
 *
 * 更糟的是正文生成只认架构版（见 authored-config-facts.ts），
 * 所以被回填进来的那份设定页副本永远用不上——它只是让作者误以为有效。
 *
 * 现在的分工：
 *   设定页·世界观   = 骨架（作者拍板，架构的输入）
 *   架构页·世界观   = 完整版（AI 展开，正文用这份）
 *
 * 两栏各自独立、互不覆盖。作者始终看得到「我要什么」和「得到了什么」。
 *
 * 保留导出是为了让调用方不必大改；它现在什么都不做，并如实报告结果。
 */

export interface ArchitectureBackfillResult {
  /** 实际填进去的设定字段（现在恒为空） */
  filled: string[]
  /** 因为已有作者内容而跳过的字段（现在恒为空） */
  skipped: string[]
}

export async function backfillArchitectureToConfig(
  _projectSession: unknown,
  _archKey: string,
  _content: string,
): Promise<ArchitectureBackfillResult> {
  return { filled: [], skipped: [] }
}
