import type { OutlineProgress } from '../shared/plot-outline-checkpoint'

export type ArchStepKey = 'premise' | 'characters' | 'worldbuilding' | 'synopsis'

type ArchCoreKey = Exclude<ArchStepKey, 'characters'>

/** 一节有没有内容：去掉空白后不为空，作者写的短内容也算（要显示出来，生成时会被覆盖）。 */
export function archSectionHasContent(value: string | null | undefined): boolean {
  return Boolean(value?.trim())
}

/**
 * 前提、世界观、情节大纲三节「有内容」与「已确认」的唯一判定，架构页、架构文档页的生成对话框与流程脊共用；角色名单由调用方按名单是否就绪补上。
 * 有内容见 archSectionHasContent。
 * 已确认：有内容，且前提、世界观超过 50 字，情节大纲按分批进度写满全书。
 */
export function judgeArchCore(
  core: Partial<Record<ArchCoreKey, string | null>> | null | undefined,
  synopsisProgress: OutlineProgress['kind'],
): { hasContent: Record<ArchCoreKey, boolean>; confirmed: Record<ArchCoreKey, boolean> } {
  const confirmedProse = (value: string | null | undefined) => archSectionHasContent(value) && (value ?? '').length > 50
  return {
    hasContent: {
      premise: archSectionHasContent(core?.premise),
      worldbuilding: archSectionHasContent(core?.worldbuilding),
      synopsis: archSectionHasContent(core?.synopsis),
    },
    confirmed: {
      premise: confirmedProse(core?.premise),
      worldbuilding: confirmedProse(core?.worldbuilding),
      synopsis: archSectionHasContent(core?.synopsis) && synopsisProgress === 'complete',
    },
  }
}

export const ARCH_STEP_ORDER: ArchStepKey[] = ['premise', 'worldbuilding', 'characters', 'synopsis']

/** 架构四节的名字（中、英）。架构页、生成对话框、提交提示与单节文档标签共用这一张；名单页的图形视图叫「关系图谱」，不与名单混名。 */
export const ARCH_STEP_NAMES: Record<ArchStepKey, readonly [string, string]> = {
  premise: ['故事前提', 'Premise'],
  characters: ['角色名单', 'Cast'],
  /*
   * 「完整版」是刻意的：设定页那栏叫「世界观 · 底稿」。
   *
   * 两栏不是重复，是两种粒度——
   *   骨架   ：作者拍板的时代、地点、规则、稀缺资源
   *   完整版 ：AI 据此展开的阶层断层、深层危机、规则细则，正文用这份
   * 名字里带上粒度，作者才分得清哪个是输入、哪个是产物。
   */
  worldbuilding: ['世界观 · 完整版', 'World · full'],
  synopsis: ['情节大纲', 'Outline'],
}

export function createDefaultArchitectureSelection(
  archStatus: Record<string, boolean>,
  initialSelectedSteps?: ArchStepKey[],
): Record<ArchStepKey, boolean> {
  const selected = new Set<ArchStepKey>()

  for (const step of ARCH_STEP_ORDER) {
    if (!archStatus[step]) selected.add(step)
  }

  /*
   * 四节都已确认、又没有明确指定要哪一节时，默认全选。
   *
   * 这时只有从「更多 → AI 生成架构…」才打得开这个对话框（主按钮已变成
   * 「下一步：章节蓝图」）。而原来的默认是「全不勾」——打开就看到
   * 「已选 0 / 4」加一行「请至少勾选一节」，按钮禁用。
   * 作者会以为「四节都做完之后不能重新生成了」。
   *
   * 默认全选的含义是明确的：进到这个对话框就是要重做，勾着的就是会被覆盖的。
   * 右侧仍会逐节标「覆盖」，作者可以取消不想动的那些。
   */
  if (selected.size === 0 && initialSelectedSteps === undefined) {
    for (const step of ARCH_STEP_ORDER) selected.add(step)
  }

  if (initialSelectedSteps) {
    /*
     * 「AI 生成此节」指定了要哪一节：**在原有基础上追加**，不要 clear。
     *
     * 原有基础是「还没生成的节」。保留它有两个理由：
     *   1. 点「生成世界观」时，前提和角色若还没生成，一并补上是合理的默认
     *   2. 清空会让「只勾那一节」变成「其余全不勾」，与旧行为相反
     *
     * 已确认的节不会被自动补进来（它们不在基础集合里），
     * 所以「不覆盖已生成内容」这条仍然成立。
     */
    for (const step of initialSelectedSteps) {
      selected.add(step)
    }
  }

  return {
    premise: selected.has('premise'),
    characters: selected.has('characters'),
    worldbuilding: selected.has('worldbuilding'),
    synopsis: selected.has('synopsis'),
  }
}
