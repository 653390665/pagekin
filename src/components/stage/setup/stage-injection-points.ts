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
  'arch:characters': 'character-architecture-details',
  'arch:worldbuilding': 'generate-world-building',
  /**
   * 情节大纲那一格绑的是**生产实际走的注入点**。
   *
   * 原来写的是 `generate-plot-architecture`，但真实路径不是它：
   * `executeWithinGeneration` 一进来发现是 mainOwned + 有 plotOutline，
   * 就直接转 `executeChapterOutline`（architecture.command.ts:1695-1697），
   * 那条路径发的是 `plotOutlinePurpose(n, mode)` = `plot-outline:chapter:<n>:normal`。
   *
   * 后果：作者在架构页绑了 Skill，界面显示「用「X」」，但逐章生成时
   * `resolveWritingSkillSlot('plot-outline:chapter:1:normal')` 找不到这一格，
   * 绑了等于没绑，且没有任何提示。
   *
   * 设置页仍同时列着「情节大纲」与「情节大纲续写」两格——那两格留给
   * 需要分别绑定的高级用法；架构页这一格只指向生产真正用的那个。
   */
  'arch:synopsis': 'plot-outline:chapter',

  // 蓝图页（逐章规划）
  'blueprint:directory': 'chapter-blueprint-directory',
  // 架构页内嵌作者锚点（原设定页故事种子字段）
  'arch:anchor:coreOutline': 'generate-field-core-outline',
  'arch:anchor:goldenFinger': 'generate-field-golden-finger',
  'arch:anchor:worldSetting': 'generate-field-world-setting',
  /*
   * 这里原来还有一行 `'blueprint:plot-continuation': 'plot-outline:chapter'`。
   * 全仓库没有任何界面引用它（`StageBlueprint.tsx` 只用 `blueprint:directory`），
   * 而它和 `arch:synopsis` 指向同一个键——同一件事两行映射，改一行漏一行。
   * 删掉。
   */
}

/** 各单栏字段注入点在 UI 中所属的舞台归属，供设置/审计识别。 */
export const FIELD_PURPOSE_DISPLAY_STAGE: Readonly<Record<string, 'setup' | 'architecture'>> = {
  'generate-field-core-outline': 'architecture',
  'generate-field-golden-finger': 'architecture',
  'generate-field-world-setting': 'architecture',
  'generate-field-writing-style': 'setup',
  'generate-field-global-guidance': 'setup',
  'generate-field-reference-works': 'setup',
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
 * 大纲侧同时登记 `plot-outline:chapter`（架构页实际用的）与
 * `generate-plot-architecture`（设置页那一格），因为作者可能在任一处绑。
 */
export const RIVAL_INJECTION_POINTS: Readonly<Record<string, readonly string[]>> = {
  'generate-world-building': ['plot-outline:chapter', 'generate-plot-architecture'],
  'plot-outline:chapter': ['generate-world-building'],
  'generate-plot-architecture': ['generate-world-building'],
}

/** 这些注入点上，两份方法档同时绑会互相打架，提示里要说清后果。 */
export function mutualRedefinitionNote(
  purpose: string,
  boundNames: readonly string[],
  text: (zh: string, en: string) => string,
): string | null {
  const uniqueNames = [...new Set(boundNames.filter(Boolean))]
  if (uniqueNames.length === 0) return null
  const rivals = RIVAL_INJECTION_POINTS[purpose]
  if (!rivals?.length) return null
  return text(
    `同一段链路上还有「${uniqueNames.join('、')}」也绑了方法档。两份都会重新定义金手指和世界规则，实测容易对不上（同一件事出现两个版本）。建议只在一处绑。`,
    `“${uniqueNames.join('”, “')}” on the same chain also has a skill bound. Both redefine the central advantage and world rules, and they tend to disagree in practice. Bind one, not both.`,
  )
}
