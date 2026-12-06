import { useCallback, useEffect, useId, useMemo, useState } from 'react'

import { loadWritingSkillBindings, saveWritingSkillBinding, type WritingSkillBindingFileV3 } from '../../../services/agent/writing-skill-bindings'
import { skillRegistry, type LoadedSkill } from '../../../services/agent/skill-registry'
import type { ProjectSessionContext } from '../../../shared/ipc-channels'
import { isWritingSkillPurpose, type WritingSkillPurpose } from '../../../shared/writing-skills'
import { currentInterfaceLocale, useLocaleStore } from '../../../stores/locale-store'
import { useProjectStore } from '../../../stores/project-store'
import { projectSessionContextFromProject } from '../../../shared/project-session-context'
import { displayedErrorMessage } from '../../../i18n/app-errors'
import { mutualRedefinitionNote, RIVAL_INJECTION_POINTS } from './stage-injection-points'

/**
 * 设定页每个字段「AI 生成」时用哪份 Skill。
 *
 * 为什么放在字段这一行，而不是设置页：
 * 设置页有 19 个注入点 × 2 类型 = 38 个下拉，`generate-field` 那几行只是其中之一，
 * 作者看到「重算单个字段」根本不知道它对应界面上的哪个输入框。放回字段本人才清楚。
 *
 * 甲方案：这里成为**唯一入口**，设置页不再显示 generate-field 那两行。
 */
export interface FieldSkillBinding {
  /** 当前绑的方法档，没有则为 null */
  bound: LoadedSkill | null
  /** 这一步可选的候选（只含声明了适用这一格的） */
  candidates: LoadedSkill[]
  /** 库里一共装了多少份（用来区分「没装」和「装了但没人为这一步写」） */
  totalSkills: number
  /** 改绑；传 null = 解绑 */
  select: (skillId: string | null) => Promise<void>
  busy: boolean
  error: string | null
  /** 同链路上另几格已绑的方法档名（用来提示「两份都会重定义同一件事」） */
  rivalNames: string[]
}

function useFieldSkillBinding(purpose: string | undefined): FieldSkillBinding {
  const project = useProjectStore(state => state.currentProject)
  const projectSession = useMemo(() => projectSessionContextFromProject(project), [project])
  const language = project?.novelConfig?.writingLanguage ?? 'zh-CN'

  const [bindings, setBindings] = useState<WritingSkillBindingFileV3['bindings']>({})
  const [skills, setSkills] = useState<LoadedSkill[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async (session: ProjectSessionContext | null) => {
    // 加载库失败不该连带把绑定也读不出来：两者独立，各自兜错。
    // 否则用户目录临时不可用时，界面会显示成「这一步没绑任何 Skill」——
    // 但其实绑了，只是没读到，作者会以为自己的配置丢了。
    try {
      await skillRegistry.loadAll()
      setSkills(skillRegistry.listAll())
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
      return
    }
    if (!session) { setBindings({}); return }
    try {
      const loaded = await loadWritingSkillBindings(session)
      setBindings(loaded.bindings)
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    }
  }, [])

  useEffect(() => { void reload(projectSession) }, [projectSession, reload])

  const candidates = useMemo(() => {
    if (!purpose) return []
    return skills
      .filter(skill => (skill.writingSkill.metadata.kind ?? 'guidance') === 'guidance')
      .filter(skill => skill.writingSkill.compatible)
      // 退役的不进候选：它们没有任何正确的注入点，列出来只会被误绑。
      // 这个过滤原来漏了，导致「沐殇专用宝可梦系统信息卡」这类已退役项
      // 仍出现在设定页下拉里（用户截图里正是它）。
      .filter(skill => !skill.writingSkill.metadata.retired)
      .filter(skill => {
        // 语言必须匹配这本书；英文专用 Skill 不该出现在中文书里
        const skillLanguage = skill.writingSkill.metadata.language
        return skillLanguage === 'bilingual' || skillLanguage === language
      })
      .filter(skill => !skill.writingSkill.metadata.supersededBy)
      /*
       * 只保留「声明了这一步」的。
       *
       * 原来的写法是「没声明 applies_to 的也留着」——因为兜底语义是「同阶段全注入」。
       * 但放在设定页这里是错的：一个字段格（如「世界观」）绑一份没声明的
       * `Chapter Review` 内置 Skill，它会在这一格真的注入，把「生成世界观」
       * 变成「审稿」。截图里那串 Chapter Review / Character Analysis /
       * Natural Prose Refinement 就是这么进来的。
       *
       * 设定页每个字段要的是「专门为这个字段写的」，不是「碰巧阶段对得上」。
       * 没有声明的，在这一格就是没有可用的——说清楚比塞进来诚实。
       */
      .filter(skill => {
        const appliesTo = skill.writingSkill.metadata.appliesTo
        if (!appliesTo?.length) return false
        return appliesTo.some(entry =>
          purpose === entry || purpose.startsWith(`${entry}-`) || purpose.startsWith(`${entry}:`))
      })
      .sort((left, right) => {
        const leftName = left.writingSkill.metadata.displayName ?? left.metadata.name
        const rightName = right.writingSkill.metadata.displayName ?? right.metadata.name
        return leftName.localeCompare(rightName, 'zh')
      })
  }, [skills, purpose, language])

  const boundId = purpose ? bindings[purpose]?.guidance : undefined
  const bound = useMemo(
    () => skills.find(skill => skill.skillId === boundId) ?? null,
    [skills, boundId],
  )

  /**
   * 同链路上另几格绑了什么——只用来提示「两份都会重定义同一件事」。
   *
   * 只报**已经在另一格绑了**的情况，不预测「如果你也绑会怎样」：
   * 提示多了会变成噪音，作者会学会无视它。
   */
  const rivalNames = useMemo(() => {
    if (!purpose) return []
    const rivals = RIVAL_INJECTION_POINTS[purpose] ?? []
    return rivals
      .map(rival => {
        const id = bindings[rival]?.guidance
        if (!id) return null
        const skill = skills.find(s => s.skillId === id)
        return skill ? (skill.writingSkill.metadata.displayName ?? skill.metadata.name) : null
      })
      .filter((name): name is string => Boolean(name))
  }, [purpose, bindings, skills])

  const select = useCallback(async (skillId: string | null) => {
    if (!projectSession || !purpose || !isWritingSkillPurpose(purpose)) return
    setBusy(true)
    setError(null)
    try {
      await saveWritingSkillBinding(projectSession, purpose as WritingSkillPurpose, 'guidance', skillId)
      setBindings(previous => {
        const next = { ...previous }
        const slot = { ...(next[purpose] ?? {}) }
        if (skillId) slot.guidance = skillId
        else delete slot.guidance
        if (Object.keys(slot).length) next[purpose] = slot
        else delete next[purpose]
        return next
      })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }, [projectSession, purpose])

  return { bound, candidates, totalSkills: skills.length, select, busy, error, rivalNames }
}

/** 字段右上角那一行：「用哪份 Skill」，点开可换。 */
export function FieldSkillPicker({ purpose }: { purpose: string | undefined }) {
  const text = useLocaleStore(state => state.text)
  const project = useProjectStore(state => state.currentProject)
  const { bound, candidates, totalSkills, select, busy, error, rivalNames } = useFieldSkillBinding(purpose)
  const [open, setOpen] = useState(false)
  const selectId = useId()

  // 没打开项目时没有「这一步用哪份」可言——不渲染，别占位置。
  if (!purpose || !project) return null

  const label = bound
    ? (bound.writingSkill.metadata.displayName ?? bound.metadata.name)
    : null

  /*
   * 「同链路上另一格也绑了」的提示。
   *
   * 只在这种情况下出现：两边都真的绑了 —— 因为实测的冲突是「两份 Skill
   * 各自重定义同一件事」，只绑一个时几乎不出问题。不预测、不劝阻，
   * 只说清会发生什么，让作者自己决定。
   */
  const rivalNote = mutualRedefinitionNote(purpose, rivalNames, text)
  const note = rivalNote
    ? <p className="mt-1 text-[0.68rem] leading-4 text-[var(--color-warn-text,#a5641a)]" data-rival-skill>{rivalNote}</p>
    : null

  /*
   * 绑着的那份已退役。
   *
   * 界面上有两个地方会说不同的话：按钮写「用「X」」（看起来在生效），
   * 下拉的默认值却是「不用（默认）」（因为退役件不在候选里）。
   * 而实际行为是：它**不注入**了（注入侧已 fail-closed），
   * 但如果没有这句说明，作者只会看到「我明明绑了，怎么没用」。
   */
  const retiredNotice = bound?.writingSkill.metadata.retired ? (
    <p className="mt-1 text-[0.68rem] leading-4 text-[var(--color-warn-text,#a5641a)]" data-retired-skill>
      {text(
        '这份 Skill 已退役（产物形状与任何步骤都不匹配），现在不会注入。换一份，或取消绑定。',
        'This skill is retired — its output shape matches no step, so it is no longer injected. Pick another one, or unbind it.',
      )}
    </p>
  ) : null

  /*
   * 没有可选的、也没绑任何东西 → 整个不渲染。
   *
   * 以前这里总有一个「选一份 Skill…」，点开只有「不用（默认）」加一句
   * 「这一步还没有专门为它写的 Skill」。11 个位置里 3 个是这种空下拉。
   *
   * 一个永远选不了东西的下拉，比没有下拉更糟：它让作者以为「这里缺东西」，
   * 于是去找一份不存在的东西。没有就说没有，不占位置。
   *
   * 例外：已经绑了（但那份后来退役、被隐藏了）仍然渲染，否则作者没法解绑。
   */
  if (candidates.length === 0 && !bound) return null

  /*
   * 只有一个候选、还没绑 → 是个是/否开关，不是选择。
   *
   * 下拉里放「不用」+ 一个选项，让人误以为有很多可选。改成一个勾选框：
   * 勾上就用它，取消就回到默认。语义和控件形状对上。
   */
  if (!bound && candidates.length === 1) {
    const only = candidates[0]
    const onlyName = only.writingSkill.metadata.displayName ?? only.metadata.name
    return (
      <div className="mt-1 text-[0.68rem] leading-4">
        <label className="inline-flex items-center gap-1 text-[var(--color-text-muted)]">
          <input
            type="checkbox"
            disabled={busy}
            onChange={event => { void select(event.target.checked ? only.skillId : null) }}
          />
          {text(`用「${onlyName}」`, `Use “${onlyName}”`)}
        </label>
        {error && <p role="alert" className="mt-1 text-[var(--color-error-text)]">{error}</p>}
        {note}
        {retiredNotice}
      </div>
    )
  }

  return (
    <div className="mt-1 text-[0.68rem] leading-4">
      {label ? (
        <button
          type="button"
          className="inline-flex items-center gap-1 text-[var(--color-text-secondary)] underline-offset-2 hover:underline"
          onClick={() => setOpen(value => !value)}
          aria-expanded={open}
        >
          {text(`用「${label}」`, `Using “${label}”`)}
        </button>
      ) : (
        <button
          type="button"
          className="text-[var(--color-text-muted)] underline-offset-2 hover:underline"
          onClick={() => setOpen(value => !value)}
          aria-expanded={open}
        >
          {text('选一份 Skill…', 'Pick a skill…')}
        </button>
      )}
      {open && (
        <div className="mt-1">
          <label className="sr-only" htmlFor={selectId}>{text('这一步用哪份 Skill', 'Skill for this step')}</label>
          <select
            id={selectId}
            className="stage-setup-field-select w-full max-w-md"
            value={bound?.skillId ?? ''}
            disabled={busy}
            onChange={event => { void select(event.target.value || null) }}
          >
            <option value="">{text('不用（默认）', 'None (default)')}</option>
            {candidates.map(skill => (
              <option key={skill.skillId} value={skill.skillId}>
                {skill.writingSkill.metadata.displayName ?? skill.metadata.name}
                {skill.writingSkill.metadata.appliesTo?.length ? text('（为这一步写的）', ' (made for this step)') : ''}
              </option>
            ))}
          </select>
          {candidates.length === 0 && (
            <p className="mt-1 text-[var(--color-text-muted)]">
              {/*
                * 两种「没有」要说不同的话：
                *   库里一份都没有  → 去导入
                *   库里有，但没有为这一步写的 → 别去导入，导入也没用
                * 以前两种情况都说「去导入」，作者会一直找一份不存在的东西。
                */}
              {totalSkills === 0
                ? text('还没有可用的 Skill，先去「设置 → 写作 Skills」导入。', 'No skills yet. Import some in Settings → Writing skills.')
                : text(
                  '这一步还没有专门为它写的 Skill。库里已有的都没有声明适用这一格，绑上去会被跳过。',
                  'No skill is written for this step yet. None of the installed skills declares it, so binding one would be skipped.',
                )}
            </p>
          )}
          {error && <p role="alert" className="mt-1 text-[var(--color-error-text)]">{error}</p>}
        </div>
      )}
      {note}
      {retiredNotice}
    </div>
  )
}
