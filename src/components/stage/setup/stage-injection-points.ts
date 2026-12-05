/**
 * 除了设定页的 6 个字段，还有哪些界面位置直接对应一个注入点。
 *
 * 这些位置原来只在「设置 → 写作 Skills」里能绑：作者在架构页点
 * 「AI 生成此节」时，看不到这一步用了什么，也改不了。
 * 设定页已经有了字段级选择器，这里把同一套组件接到其余三处。
 *
 * 只映射「一个界面操作 = 一个注入点」的情况。
 * 像「AI 生成架构」这种一次跑 4 步的批量操作不在此列——它没有单一步骤可绑。
 */
export const STAGE_INJECTION_POINT: Readonly<Record<string, string>> = {
  // 架构页四节
  'arch:premise': 'generate-core-seed',
  'arch:characters': 'character-architecture-manifest',
  'arch:worldbuilding': 'generate-world-building',
  'arch:synopsis': 'generate-plot-architecture',

  // 蓝图页（逐章规划）
  'blueprint:directory': 'chapter-blueprint-directory',
  'blueprint:plot-continuation': 'plot-outline:chapter',
}

/**
 * 同一段链路上，会「各自重定义同一件事」的注入点对。
 *
 * 实测（三步全跑通、多组样本）：世界观与大纲**同时绑 Skill** 时，
 * 两份 Skill 的模板都要求重新定义金手指/力量体系/核心资源，
 * 中间的输入又都是上游产物，于是同一件事被独立采样两次，结果对不上。
 *
 *   同一份输入跑三次，「白香配方归谁」得到三个版本：
 *     世界观说「卫昭持有」／大纲说「沈青梧自制」／大纲后文又让卫昭交出配方
 *   有一次大纲还发明了世界观里不存在的「听召契」，撑起 3 章主线
 *
 * 只绑一个时几乎不冲突，所以这里不是禁止，是提醒作者「同一件事只让一处定」。
 *
 * 键与值互相指向，两边都要登记：作者可能先绑世界观，也可能先绑大纲。
 */
export const RIVAL_INJECTION_POINTS: Readonly<Record<string, readonly string[]>> = {
  'generate-world-building': ['generate-plot-architecture'],
  'generate-plot-architecture': ['generate-world-building'],
}

/** 这些注入点上，两份方法档同时绑会互相打架，提示里要说清后果。 */
export function mutualRedefinitionNote(
  purpose: string,
  boundNames: readonly string[],
  text: (zh: string, en: string) => string,
): string | null {
  if (boundNames.length === 0) return null
  const rivals = RIVAL_INJECTION_POINTS[purpose]
  if (!rivals?.length) return null
  return text(
    `同一段链路上还有「${boundNames.join('、')}」也绑了方法档。两份都会重新定义金手指和世界规则，实测容易对不上（同一件事出现两个版本）。建议只在一处绑。`,
    `“${boundNames.join('”, “')}” on the same chain also has a skill bound. Both redefine the central advantage and world rules, and they tend to disagree in practice. Bind one, not both.`,
  )
}
