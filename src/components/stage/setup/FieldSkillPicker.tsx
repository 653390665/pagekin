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
  /**
   * 未声明 `applies_to` 的 Skill：注入侧**每一步都会注入**它们。
   *
   * 与 `candidates` 分开：并进同一个下拉会让字段格变成搜索题，
   * 但不列出来又等于撒谎（旧文案说「绑上去会被跳过」，实际会注入）。
   */
  universalCandidates: LoadedSkill[]
  /** 库里一共装了多少份（用来区分「没装」和「装了但没人为这一步写」） */
  totalSkills: number
  /**
   * 库读完了没有。
   *
   * 与 `totalSkills === 0` 分开：**还没读完**和**确实没装**是两件事。
   * 混在一起时作者会看到某一节整块消失、另一节正常——像是坏了一半。
   */
  loaded: boolean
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
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async (session: ProjectSessionContext | null) => {
    // 加载库失败不该连带把绑定也读不出来：两者独立，各自兜错。
    // 否则用户目录临时不可用时，界面会显示成「这一步没绑任何 Skill」——
    // 但其实绑了，只是没读到，作者会以为自己的配置丢了。
    try {
      // 同一页上的多个选择器共享这一次加载。用 `loadAll` 会各自排队全量读一遍，
      // 先挂载的几格有内容、最后一格还是空白——看起来像「这节没有 Skill 入口」。
      await skillRegistry.loadAllShared()
      setSkills(skillRegistry.listAll())
      setLoaded(true)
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

  /**
   * 未声明 `applies_to` 的 Skill —— 它们在注入侧**每一步都会注入**。
   *
   * 单独一列，不并进 `candidates`：
   *
   *   - 并进去会让字段格又变成「一份本格专用 + 7 份内置通用」的搜索题，
   *     上一轮作者投诉的就是这个（「Chapter Review / Character Analysis
   *     混进了世界观那格」）。
   *   - 但不列出来是**撒谎**：这类 Skill 绑上确实会注入，
   *     而旧文案说「绑上去会被跳过」。
   *
   * 所以：默认收起、单独一组、说明它会在每一步生效。
   */
  const universalCandidates = useMemo(() => {
    if (!purpose) return []
    const exact = new Set(candidates.map(skill => skill.skillId))
    return skills
      .filter(skill => (skill.writingSkill.metadata.kind ?? 'guidance') === 'guidance')
      .filter(skill => skill.writingSkill.compatible)
      .filter(skill => !skill.writingSkill.metadata.retired)
      .filter(skill => !skill.writingSkill.metadata.supersededBy)
      .filter(skill => {
        const skillLanguage = skill.writingSkill.metadata.language
        return skillLanguage === 'bilingual' || skillLanguage === language
      })
      .filter(skill => !exact.has(skill.skillId))
      // 只有「完全没声明」的才算全注入。声明了但没覆盖本格的，绑上会被跳过，
      // 那是另一类，不该混进来。
      .filter(skill => !skill.writingSkill.metadata.appliesTo?.length)
      .sort((left, right) => {
        const leftName = left.writingSkill.metadata.displayName ?? left.metadata.name
        const rightName = right.writingSkill.metadata.displayName ?? right.metadata.name
        return leftName.localeCompare(rightName, 'zh')
      })
  }, [skills, purpose, language, candidates])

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
    /*
     * 自己**没绑**时不提示。
     *
     * 提示说的是「两份都会重定义同一件事」——那是一个关于「两份」的事实陈述。
     * 只绑了对面那一份时，这句陈述不成立，而且它劝阻的是一件还没发生的事。
     *
     * 原来漏了这个判断：`RIVAL_INJECTION_POINTS` 是对称登记的（作者可能先绑
     * 世界观，也可能先绑大纲），于是没绑的那一格也会看到「两份都会……」。
     */
    if (!bindings[purpose]?.guidance) return []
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
    if (!projectSession || !purpose) return
    /*
     * 非法注入点不能静默 return。
     *
     * 核心大纲就是这个情况：`generate-field-core-outline` 不在
     * `WRITING_SKILL_PURPOSES` 里，作者选了 Skill 会毫无反馈——
     * 没有写文件、没有报错。这和仓库里反复修的那类「绑了等于没绑」同型。
     *
     * 这里给出可见的错误，比假装成功好。
     */
    if (!isWritingSkillPurpose(purpose)) {
      setError(useLocaleStore.getState().text(
        '这一格还没有对应的 Skill 注入点，绑定无法保存。请先把它加进写作 Skill 的注入点列表。',
        'This field has no matching skill injection point yet, so the binding cannot be saved.',
      ))
      return
    }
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

  return { bound, candidates, universalCandidates, totalSkills: skills.length, loaded, select, busy, error, rivalNames }
}

/** 字段右上角那一行：「用哪份 Skill」，点开可换。 */
export function FieldSkillPicker({ purpose }: { purpose: string | undefined }) {
  const text = useLocaleStore(state => state.text)
  const project = useProjectStore(state => state.currentProject)
  const { bound, candidates, universalCandidates, totalSkills, loaded, select, busy, error, rivalNames } = useFieldSkillBinding(purpose)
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
   * 「没有专用候选」这一状态要**始终**说一句，无论有没有通用候选。
   *
   * 两种来源，说不同的话：
   *   - 有通用候选：下拉里能选到它们，但作者要知道这一步没有为它写的
   *   - 连通用候选都没有：只有说明，没有下拉
   *
   * 为什么要统一：作者看到的都是「这一步没有专用 Skill」，
   * 只是「有没有别的东西可选」不同。分成两种元素会让「这一节看起来不一样」，
   * 而真正要说的是同一件事。
   */
  const noDedicatedNote = candidates.length === 0 ? (
    <p className="mt-1 text-[0.68rem] leading-4 text-[var(--color-text-muted)]" data-no-candidate>
      {universalCandidates.length > 0
        ? text(
          '这一步还没有专门为它写的 Skill。下面「未声明步骤」那组是通用方法，绑上会在每一步生效，包括这一步。',
          'No skill is written for this step yet. The “no step declared” group below is general guidance that applies at every step, including this one.',
        )
        : text(
          '这一步还没有专门为它写的 Skill。库里的 Skill 都声明了别的步骤，绑在这里会被跳过。',
          'No skill is written for this step yet. Every installed skill declares other steps, so binding one here would be skipped.',
        )}
    </p>
  ) : null

  /*
   * 没有可选的、也没绑任何东西 → 不渲染下拉。
   *
   * 以前这里总有一个「选一份 Skill…」，点开只有「不用（默认）」加一句
   * 「这一步还没有专门为它写的 Skill」。11 个位置里 3 个是这种空下拉。
   * 一个永远选不了东西的下拉，比没有下拉更糟：它让作者以为「这里缺东西」。
   *
   * 但**完全静默**也有代价：架构页「角色名单」真实数据里 0 份候选，
   * 整块消失后作者无法区分「这一步本来就没有」和「我装漏了」。
   *
   * 折中：
   *   库里有 Skill、但没有一份声明这一步 → 说一句「没有为这一步写的」，
   *     因为这说明作者装过东西，只是没装对的。
   *   库里一份都没有 → 什么都不说（那种情况作者应该先去导入，
   *     而设定页顶部本来就有导入提示）。
   *
   * 注意「库里一份都没有」有两种来源，**必须分开**：
   *   真的没装（`loaded` 且为空）        → 静默
   *   还没加载完（`!loaded`）            → 说「正在读取」
   * 后者是这次修掉的真 bug：四个选择器各自 `loadAll()`，串行扫 121 份文件，
   * 架构页截图里「情节大纲」那一格整块消失，其实是它还没轮到。
   * 作者看到的是「这一节没有 Skill 入口」，而另外三节有——像是坏了一半。
   */
  if (candidates.length === 0 && universalCandidates.length === 0 && !bound) {
    if (!loaded) {
      return (
        <p className="mt-1 text-[0.68rem] leading-4 text-[var(--color-text-muted)]" data-skill-loading>
          {text('正在读取 Skill 库…', 'Loading the skill library…')}
        </p>
      )
    }
    if (totalSkills === 0) return null
    return noDedicatedNote
  }

  /*
   * 只有一个候选、还没绑 → 是个是/否开关，不是选择。
   *
   * 下拉里放「不用」+ 一个选项，让人误以为有很多可选。改成一个勾选框：
   * 勾上就用它，取消就回到默认。语义和控件形状对上。
   *
   * 但**存在全注入候选时不套用**：勾选框藏住了「还有别的可选」，
   * 而作者此刻恰恰需要看到那些（它们绑上也会生效）。
   */
  if (!bound && candidates.length === 1 && universalCandidates.length === 0) {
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
            {/*
              * 已绑定、但它不在候选里（退役 / 语言不符 / 被新版取代 / 声明了别的步骤）。
              *
              * 不补这一项的话，`value` 找不到对应 option，浏览器会落到第一项——
              * 于是按钮写「用「X」」、下拉却显示「不用（默认）」，两个控件各说一套。
              *
              * 补成禁用项：作者能看到「我绑的是这个」，也能理解「它现在不可选」。
              * 想解绑就在下面正常选「不用（默认）」——那一项永远可用。
              */}
            {bound
              && !candidates.some(skill => skill.skillId === bound.skillId)
              && !universalCandidates.some(skill => skill.skillId === bound.skillId) && (
                <option value={bound.skillId} disabled>
                  {bound.writingSkill.metadata.displayName ?? bound.metadata.name}
                  {text('（当前绑定，已不可用）', ' (currently bound, no longer available)')}
                </option>
              )}
            {candidates.map(skill => (
              <option key={skill.skillId} value={skill.skillId}>
                {skill.writingSkill.metadata.displayName ?? skill.metadata.name}
                {/*
                  * 「为这一步写的」只在**精确声明了本格**时才标。
                  *
                  * 原来只看 `appliesTo?.length`——一份只声明粗粒度
                  * `generate-field` 的 Skill 会出现在每个字段格，而且都标
                  * 「为这一步写的」。它确实会靠前缀注入，但不是为这一格写的。
                  */}
                {skill.writingSkill.metadata.appliesTo?.includes(purpose!)
                  ? text('（为这一步写的）', ' (made for this step)')
                  : ''}
              </option>
            ))}
            {/*
              * 未声明 `applies_to` 的 Skill：注入侧**每一步都会注入**。
              *
              * 单独一组，不混进上面：混进去会让字段格重新变成「一份本格专用 +
              * 七份内置通用」的搜索题，作者上一轮投诉的正是这个。
              * 但完全不列又是撒谎——旧文案说「绑上去会被跳过」，而它们真的会注入。
              */}
            {universalCandidates.length > 0 && (
              <optgroup label={text(
                `未声明步骤（绑上会注入到每一步）· ${universalCandidates.length}`,
                `No step declared (injected at every step) · ${universalCandidates.length}`,
              )}>
                {universalCandidates.map(skill => (
                  <option key={skill.skillId} value={skill.skillId}>
                    {skill.writingSkill.metadata.displayName ?? skill.metadata.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {error && <p role="alert" className="mt-1 text-[var(--color-error-text)]">{error}</p>}
        </div>
      )}
      {/*
        * 说明放在下拉**外面**。
        *
        * 放在 `open &&` 里面时，作者不点开就永远看不到「这一步没有专用的」——
        * 而这恰恰是他在决定要不要点开之前就该知道的事。
        */}
      {noDedicatedNote}
      {note}
      {retiredNotice}
    </div>
  )
}
