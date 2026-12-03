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
