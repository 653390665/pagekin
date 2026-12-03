import { useCallback, useEffect, useId, useMemo, useState } from 'react'

import { loadWritingSkillBindings, saveWritingSkillBinding, type WritingSkillBindingFileV3 } from '../../../services/agent/writing-skill-bindings'
import { skillRegistry, type LoadedSkill } from '../../../services/agent/skill-registry'
import type { ProjectSessionContext } from '../../../shared/ipc-channels'
import { isWritingSkillPurpose, type WritingSkillPurpose } from '../../../shared/writing-skills'
import { currentInterfaceLocale, useLocaleStore } from '../../../stores/locale-store'
import { useProjectStore } from '../../../stores/project-store'
import { projectSessionContextFromProject } from '../../../shared/project-session-context'
import { displayedErrorMessage } from '../../../i18n/app-errors'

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
  /** 这一步可选的候选（已按「声明适用」排序，不适用的折叠在后面） */
  candidates: LoadedSkill[]
  /** 改绑；传 null = 解绑 */
  select: (skillId: string | null) => Promise<void>
  busy: boolean
  error: string | null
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
      .filter(skill => {
        // 语言必须匹配这本书；英文专用 Skill 不该出现在中文书里
        const skillLanguage = skill.writingSkill.metadata.language
        return skillLanguage === 'bilingual' || skillLanguage === language
      })
      .filter(skill => !skill.writingSkill.metadata.supersededBy)
      .filter(skill => {
        // 声明了 applies_to 的，只要没排除这一步就留着
        const appliesTo = skill.writingSkill.metadata.appliesTo
        if (!appliesTo?.length) return true
        return appliesTo.some(entry =>
          purpose === entry || purpose.startsWith(`${entry}-`) || purpose.startsWith(`${entry}:`))
      })
      .sort((left, right) => {
        // 声明了这一步的排前面，其余按名字
        const leftDeclared = left.writingSkill.metadata.appliesTo?.length ? 0 : 1
        const rightDeclared = right.writingSkill.metadata.appliesTo?.length ? 0 : 1
        if (leftDeclared !== rightDeclared) return leftDeclared - rightDeclared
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

  return { bound, candidates, select, busy, error }
}

/** 字段右上角那一行：「用哪份 Skill」，点开可换。 */
export function FieldSkillPicker({ purpose }: { purpose: string | undefined }) {
  const text = useLocaleStore(state => state.text)
  const project = useProjectStore(state => state.currentProject)
  const { bound, candidates, select, busy, error } = useFieldSkillBinding(purpose)
  const [open, setOpen] = useState(false)
  const selectId = useId()

  // 没打开项目时没有「这一步用哪份」可言——不渲染，别占位置。
  if (!purpose || !project) return null

  const label = bound
    ? (bound.writingSkill.metadata.displayName ?? bound.metadata.name)
    : null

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
              {text('还没有可用的 Skill，先去「设置 → 写作 Skills」导入。', 'No skills yet. Import some in Settings → Writing skills.')}
            </p>
          )}
          {error && <p role="alert" className="mt-1 text-[var(--color-error-text)]">{error}</p>}
        </div>
      )}
    </div>
  )
}
