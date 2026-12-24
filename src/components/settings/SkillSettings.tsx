import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ChevronDown, FileText, FolderOpen, Link2, RefreshCw } from 'lucide-react'
import type { OutdatedBundledWritingSkill, ProjectSessionContext, WritingSkillPresetPackSummary } from '../../shared/ipc-channels'
import { projectSessionContextFromProject, sameProjectPathKey } from '../../shared/project-session-context'
import { pluralEn } from '../../shared/plural-en'
import { SegmentedControl } from '../ui/SegmentedControl'
import {
  BINDING_UI_LIVES_ELSEWHERE,
  CREATOR_PRIMARY_PURPOSES,
  CREATOR_SECONDARY_PURPOSES,
  EMPTY_SLOT_BINDABLE,
  MAX_WRITING_SKILL_BYTES,
  WRITING_SKILL_PURPOSES,
  WRITING_SKILL_STAGES,
  isAgentOnlyWritingSkill,
  writingSkillStageOfPurpose,
  type LocalWritingSkillSourceKind,
  type WritingSkillKind,
  type WritingSkillPurpose,
} from '../../shared/writing-skills'
import { currentInterfaceLocale, useLocaleStore } from '../../stores/locale-store'
import { useLayoutStore } from '../../stores/layout-store'
import { navigate } from '../../stores/navigation/navigation-intents'
import { useProjectStore } from '../../stores/project-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { FIELD_PURPOSE_DISPLAY_STAGE } from '../stage/setup/stage-injection-points'
import { resolveWritingLanguage } from '../../shared/writing-language'
import { ipc } from '../../services/ipc-client'
import { globalEventBus } from '../../shared/event-bus'
import { skillRegistry, type LoadedSkill } from '../../services/agent/skill-registry'
import {
  applyWritingSkillPresetPack,
  clearProjectWritingSkillBindings,
  inspectPresetPackStatus,
  loadWritingSkillBindings,
  saveWritingSkillBinding,
  type PresetPackApplyMode,
  type PresetPackInspection,
} from '../../services/agent/writing-skill-bindings'
import { BookActiveSkillsOverview } from './BookActiveSkillsOverview'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { NativeSelect } from '../ui/NativeSelect'
import { confirm as confirmAction } from '../ui/Confirm'
import { toast } from '../ui/Toast'
import { useUnsavedSettings } from './unsaved-settings'
import { displayedErrorMessage } from '../../i18n/app-errors'
import {
  KIND_COPY,
  LENGTH_OPTIONS,
  PURPOSE_COPY,
  VISIBLE_WRITING_SKILL_SLOT_COUNT,
  WRITING_SKILL_SLOT_COUNT,
  appliesToPurpose,
  emptySlotReason,
  groupSkillsByLine,
  localizedSkillLabel,
  matchesSkillFacets,
  matchesSkillQuery,
  purposeCopy,
  skillFacetKey,
  skillLabel,
  stageCopy,
  type LengthFilter,
} from './skill-settings-helpers'
import { SkillPresetPacksSection } from './SkillPresetPacksSection'
import { CandidateCard, SkillLibrarySection, type SkillCandidate } from './SkillLibrarySection'

export { VISIBLE_WRITING_SKILL_SLOT_COUNT, WRITING_SKILL_SLOT_COUNT }

export default function SkillSettings() {
  const text = useLocaleStore(state => state.text)
  const project = useProjectStore(state => state.currentProject)
  const projectSession = useMemo(() => projectSessionContextFromProject(project), [project])
  const activeRuns = useWorkflowStore(state => state.activeRuns)
  const activeProjectRuns = useMemo(
    () => activeRuns.filter(run => run.status !== 'cancelling' && sameProjectPathKey(run.projectPath, project?.path)),
    [activeRuns, project?.path],
  )
  const writingLanguage = resolveWritingLanguage(project?.novelConfig?.writingLanguage)
  const languageFits = (skill: LoadedSkill) => {
    const language = skill.writingSkill.metadata.language
    return language === 'bilingual' || language === writingLanguage
  }
  const [skills, setSkills] = useState<LoadedSkill[]>([])
  const [presetPacks, setPresetPacks] = useState<WritingSkillPresetPackSummary[]>([])
  const [outdatedBundled, setOutdatedBundled] = useState<OutdatedBundledWritingSkill[]>([])
  const [bindings, setBindings] = useState<Record<string, Partial<Record<WritingSkillKind, string>>>>({})
  const [sourceUrl, setSourceUrl] = useState('')
  const [candidate, setCandidate] = useState<SkillCandidate | null>(null)
  const [manualImportOpen, setManualImportOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [skillQuery, setSkillQuery] = useState('')
  const [lengthFilter, setLengthFilter] = useState<LengthFilter>('all')
  const [lineFilter, setLineFilter] = useState<string>('all')
  const [expandedInactive, setExpandedInactive] = useState<WritingSkillPurpose[]>([])
  const [showAdvancedSlots, setShowAdvancedSlots] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([])
  const [highlightedPurpose, setHighlightedPurpose] = useState<WritingSkillPurpose | null>(null)
  const [scrollTarget, setScrollTarget] = useState<{ purpose: WritingSkillPurpose | null; seq: number } | null>(null)
  const settingsFocusTarget = useLayoutStore(state => state.settingsFocusTarget)
  const [highlightPresetPacks, setHighlightPresetPacks] = useState(() => settingsFocusTarget === 'preset-packs')
  const [prevFocusTarget, setPrevFocusTarget] = useState(settingsFocusTarget)
  if (settingsFocusTarget !== prevFocusTarget) {
    setPrevFocusTarget(settingsFocusTarget)
    if (settingsFocusTarget === 'preset-packs') {
      setHighlightPresetPacks(true)
    }
  }
  const bindingsSectionRef = useRef<HTMLElement>(null)
  const presetPacksRef = useRef<HTMLDivElement>(null)
  const selfEmitRef = useRef(false)
  useUnsavedSettings(sourceUrl.trim() !== '' || candidate !== null)

  const loadPresetPacks = async (): Promise<WritingSkillPresetPackSummary[]> => {
    try {
      const packs = await ipc.invoke('skills:list-presets')
      return Array.isArray(packs) ? packs : []
    } catch {
      return []
    }
  }

  const loadOutdatedBundled = async (): Promise<OutdatedBundledWritingSkill[]> => {
    try {
      const items = await ipc.invoke('skills:list-outdated-bundled')
      return Array.isArray(items) ? items : []
    } catch {
      return []
    }
  }

  const emitWritingSkillsRefresh = () => {
    if (!projectSession) return
    selfEmitRef.current = true
    try {
      globalEventBus.emit('REFRESH_RESOURCE', {
        resources: ['writingSkills'],
        projectPath: projectSession.projectPath,
        projectSession,
      })
    } finally {
      selfEmitRef.current = false
    }
  }

  const reload = async (session: ProjectSessionContext | null = projectSession) => {
    await skillRegistry.loadAll()
    setSkills(skillRegistry.listAll())
    const [packs, outdated] = await Promise.all([loadPresetPacks(), loadOutdatedBundled()])
    setPresetPacks(packs)
    setOutdatedBundled(outdated)
    if (session) {
      const loaded = await loadWritingSkillBindings(session)
      setBindings(loaded.bindings)
    } else {
      setBindings({})
    }
  }

  useEffect(() => {
    let disposed = false
    void (async () => {
      try {
        await skillRegistry.loadAll()
        if (disposed) return
        setSkills(skillRegistry.listAll())
        const [packs, outdated] = await Promise.all([loadPresetPacks(), loadOutdatedBundled()])
        if (disposed) return
        setPresetPacks(packs)
        setOutdatedBundled(outdated)
        if (projectSession) {
          const loaded = await loadWritingSkillBindings(projectSession)
          if (!disposed) setBindings(loaded.bindings)
        } else setBindings({})
      } catch (cause) {
        if (!disposed) setError(displayedErrorMessage(currentInterfaceLocale(), cause))
      }
    })()
    return () => { disposed = true }
  }, [projectSession])

  useEffect(() => {
    if (!projectSession) return
    return globalEventBus.on('REFRESH_RESOURCE', payload => {
      if (selfEmitRef.current) return
      if (!sameProjectPathKey(projectSession.projectPath, payload.projectPath)) return
      if (payload.resources.includes('all') || payload.resources.includes('writingSkills')) {
        void loadWritingSkillBindings(projectSession)
          .then(loaded => setBindings(loaded.bindings))
          .catch(() => undefined)
      }
    })
  }, [projectSession])

  const inspectSource = async () => {
    setBusy(true)
    setError(null)
    setCandidate(null)
    try {
      const result = await ipc.invoke('skills:inspect-github', sourceUrl.trim())
      if (!result.success || !result.inspection) throw new Error(result.error || text('Skill 检查失败', 'Skill inspection failed'))
      setCandidate({ origin: 'github', inspection: result.inspection })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const pickLocal = async (kind: LocalWritingSkillSourceKind) => {
    setBusy(true)
    setError(null)
    try {
      const result = await ipc.invoke('skills:pick-local', kind)
      if (result.success && result.cancelled) return
      setCandidate(null)
      if (!result.success || !result.inspection) throw new Error(result.error || text('Skill 检查失败', 'Skill inspection failed'))
      setCandidate({ origin: 'local', inspection: result.inspection })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const installCandidate = async () => {
    if (!candidate?.inspection.compatible) return
    const { inspection } = candidate
    if (!await confirmAction(text(
      `确认把“${inspection.metadata.name}”安装到全局写作 Skill 库？安装时会重新读取并核对内容。`,
      `Install “${inspection.metadata.name}” in the global writing skill library? Its content will be read again and verified.`,
    ), { title: text('安装写作 Skill', 'Install writing skill') })) return
    setBusy(true)
    setError(null)
    try {
      const result = candidate.origin === 'local'
        ? await ipc.invoke('skills:install-local', candidate.inspection.candidateId)
        : await ipc.invoke('skills:install-github', candidate.inspection.sourceUrl)
      if (!result.success) throw new Error(result.error || text('Skill 安装失败', 'Skill installation failed'))
      await reload()
      emitWritingSkillsRefresh()
      setCandidate(null)
      if (candidate.origin === 'github') setSourceUrl('')
    } catch (cause) {
      setCandidate(null)
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const updateBinding = async (purpose: WritingSkillPurpose, kind: WritingSkillKind, skillId: string) => {
    if (!projectSession) return
    if (skillId) {
      const skill = skills.find(entry => entry.skillId === skillId)
      if (skill?.writingSkill.metadata.bindRecommendation === 'advisory') {
        const reason = skill.writingSkill.metadata.advisoryReason
        const proceed = reason === 'shape-conflict'
          ? await confirmAction(text(
            `“${skillLabel(skill)}”产出的结构与这一步要求的输出格式对不上。绑上之后这一步可能直接解析失败，不是效果变差。\n\n继续绑吗？建议用法：临时绑 → 跑一次 → 把结果复制出来 → 解绑。`,
            `“${skillLabel(skill)}” produces a structure that does not match the output format this step requires. Binding it may make this step fail to parse outright, not merely produce worse output.\n\nContinue? Recommended: bind temporarily, run once, copy the result out, then unbind.`,
          ), { title: text('绑定输出格式冲突的 Skill', 'Bind a format-conflicting skill') })
          : await confirmAction(text(
            `“${skillLabel(skill)}”产出的是分析报告，不是写作方法。绑死会让模型同时收到「输出报告」和「输出合同」两套要求。\n\n继续绑吗？建议用法：临时绑 → 跑一次 → 解绑，报告粘进知识库。`,
            `“${skillLabel(skill)}” produces an analysis report, not writing guidance. Binding it permanently makes the model receive both "write a report" and the output contract.\n\nContinue? Recommended: bind temporarily, run once, unbind, and paste the report into the knowledge base.`,
          ), { title: text('绑定报告型 Skill', 'Bind a report skill') })
        if (!proceed) return
      }
    }
    setBusy(true)
    setError(null)
    try {
      await saveWritingSkillBinding(projectSession, purpose, kind, skillId || null)
      setBindings(previous => {
        const next = { ...previous }
        const slot = { ...(next[purpose] ?? {}) }
        if (skillId) slot[kind] = skillId
        else delete slot[kind]
        if (Object.keys(slot).length) next[purpose] = slot
        else delete next[purpose]
        return next
      })
      emitWritingSkillsRefresh()
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const installPresetPack = async (pack: WritingSkillPresetPackSummary) => {
    const remaining = Math.max(0, pack.totalCount - pack.installedCount)
    const outdated = pack.outdatedCount ?? 0
    if (remaining <= 0 && outdated <= 0) return
    if (remaining > 0) {
      const promptMessage = outdated > 0
        ? text(
          `确认装入「${pack.title.zhCN}」中的 ${remaining} 份未安装 Skill，并更新 ${outdated} 份旧版 Skill？`,
          `Install ${remaining} new ${pluralEn(remaining, 'skill')} and update ${outdated} outdated ${pluralEn(outdated, 'skill')} from "${pack.title.enUS}"?`,
        )
        : text(
          `确认装入「${pack.title.zhCN}」中的 ${remaining} 份未安装 Skill 到全局 Skill 库？`,
          `Install ${remaining} ${pluralEn(remaining, 'skill')} from "${pack.title.enUS}" into the global skill library?`,
        )
      if (!await confirmAction(promptMessage, { title: text('装入预设 Skill 包', 'Install preset skill pack') })) return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await ipc.invoke('skills:install-preset-pack', pack.id)
      if (!result.success) {
        throw new Error(result.error || text('预设包安装失败', 'Preset pack installation failed'))
      }
      await reload()
      emitWritingSkillsRefresh()
      const updatedCount = result.updatedCount ?? 0
      const installedCount = result.installedCount ?? 0
      if (remaining === 0 && updatedCount > 0) {
        toast.success(text(
          `已更新 ${updatedCount} 份旧版 Skill，返回作品页即可选用`,
          `Updated ${updatedCount} outdated ${pluralEn(updatedCount, 'skill')}; return to the book to pick one`,
        ))
      } else if (installedCount > 0 || updatedCount > 0) {
        toast.success(text(
          `已装入 ${installedCount} 份 Skill${updatedCount > 0 ? `并更新 ${updatedCount} 份旧版` : ''}`,
          `Installed ${installedCount} ${pluralEn(installedCount, 'skill')}${updatedCount > 0 ? ` and updated ${updatedCount}` : ''}`,
        ))
      }
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const syncAllOutdatedBundled = async () => {
    if (outdatedBundled.length === 0) return
    setBusy(true)
    setError(null)
    try {
      const result = await ipc.invoke('skills:sync-outdated-bundled')
      if (!result?.success) {
        setError(displayedErrorMessage(
          currentInterfaceLocale(),
          result?.error || text('更新旧版 Skill 失败', 'Could not update outdated skills'),
        ))
        return
      }
      await reload()
      emitWritingSkillsRefresh()
      const updatedCount = result.updatedCount ?? outdatedBundled.length
      toast.success(text(
        `已更新 ${updatedCount} 份旧版 Skill，返回作品页即可选用`,
        `Updated ${updatedCount} outdated ${pluralEn(updatedCount, 'skill')}; return to the book to pick one`,
      ))
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const applyPresetPack = async (pack: WritingSkillPresetPackSummary, mode: PresetPackApplyMode = 'fill-empty') => {
    if (!projectSession || pack.installedCount <= 0) return
    setBusy(true)
    setError(null)
    try {
      if ((pack.outdatedCount ?? 0) > 0) {
        const refreshed = await ipc.invoke('skills:install-preset-pack', pack.id)
        if (!refreshed.success) {
          throw new Error(refreshed.error || text('预设包更新失败', 'Preset pack update failed'))
        }
      }
      await skillRegistry.loadAll()
      const currentSkills = skillRegistry.listAll()
      setSkills(currentSkills)
      if ((pack.outdatedCount ?? 0) > 0) {
        setPresetPacks(await loadPresetPacks())
      }
      const result = await applyWritingSkillPresetPack(
        projectSession,
        pack.skillIds,
        currentSkills,
        writingLanguage,
        mode,
      )
      setBindings(result.nextBindings)
      if (result.appliedCount > 0) {
        if (mode === 'replace') {
          const filled = result.appliedCount - result.replacedCount
          toast.success(text(
            filled > 0 && result.replacedCount > 0
              ? `已替换 ${result.replacedCount} 项已有绑定，并补齐 ${filled} 项空位`
              : result.replacedCount > 0
                ? `已替换《${project?.name ?? '当前作品'}》的 ${result.replacedCount} 项绑定`
                : `已自动绑定 ${result.appliedCount} 项到当前作品`,
            filled > 0 && result.replacedCount > 0
              ? `Replaced ${result.replacedCount} binding(s) and filled ${filled} empty slot(s)`
              : result.replacedCount > 0
                ? `Replaced ${result.replacedCount} binding(s) for “${project?.name ?? 'this book'}”`
                : `Bound ${result.appliedCount} slot(s) to this book`,
          ))
        } else {
          toast.success(text(
            result.skippedCount > 0
              ? `已自动绑定 ${result.appliedCount} 项，跳过 ${result.skippedCount} 项已有绑定`
              : `已自动绑定 ${result.appliedCount} 项到当前作品`,
            result.skippedCount > 0
              ? `Bound ${result.appliedCount} slot(s); skipped ${result.skippedCount} existing binding(s)`
              : `Bound ${result.appliedCount} slot(s) to this book`,
          ))
        }
      } else if (result.skippedCount > 0) {
        toast.info(text(
          `跳过 ${result.skippedCount} 项已有绑定，未覆盖原有配置`,
          `Skipped ${result.skippedCount} existing binding(s); kept your current setup`,
        ))
      } else {
        toast.info(text(
          '当前作品已生效此预设包，无需改动',
          'This preset pack is already active for this book',
        ))
      }
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const clearAllBookBindings = async () => {
    if (!projectSession || totalBoundIncludingSecondary <= 0) return
    if (!await confirmAction(text(
      `清空《${project?.name ?? '当前作品'}》的全部 ${totalBoundIncludingSecondary} 格 Skill 绑定？全局 Skill 库不会被删除。`,
      `Clear all ${totalBoundIncludingSecondary} skill binding(s) in “${project?.name ?? 'this book'}”? Installed skills are not deleted.`,
    ), { title: text('清空本书绑定', 'Clear book bindings') })) return
    setBusy(true)
    setError(null)
    try {
      await clearProjectWritingSkillBindings(projectSession)
      setBindings({})
      toast.success(text('已清空当前作品的 Skill 绑定', 'Cleared skill bindings for this book'))
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const uninstall = async (skill: LoadedSkill) => {
    if (skill.source !== 'user') return
    const activeUsing = activeProjectRuns.filter(run =>
      run.writingSkills?.some(item => item.skillId === skill.skillId),
    )
    const activeWarning = activeUsing.length > 0
      ? text(
        `\n\n注意：当前运行中的任务（${activeUsing.map(run => `「${run.title}」`).join('、')}）启动时已冻结该 Skill。正在执行的步骤不受影响，但之后新建的任务将无法再找到它。`,
        `\n\nNote: Active workflow run(s) (${activeUsing.map(run => `"${run.title}"`).join(', ')}) froze this skill at start. Running steps keep their snapshot, but future launches will not find it.`,
      )
      : ''
    if (!await confirmAction(text(
      `卸载“${skillLabel(skill)}”？当前项目中的绑定也会解除。${activeWarning}`,
      `Uninstall “${skillLabel(skill)}”? Its bindings in the current project will also be removed.${activeWarning}`,
    ), { title: text('卸载写作 Skill', 'Uninstall writing skill'), danger: true })) return
    setBusy(true)
    setError(null)
    try {
      if (projectSession) {
        for (const purpose of WRITING_SKILL_PURPOSES) {
          for (const kind of ['guidance', 'style'] as const) {
            if (bindings[purpose]?.[kind] === skill.skillId) {
              await saveWritingSkillBinding(projectSession, purpose, kind, null)
            }
          }
        }
      }
      const result = await ipc.invoke('skills:uninstall-user', skill.metadata.name)
      if (!result.success) throw new Error(result.error || text('Skill 卸载失败', 'Skill uninstall failed'))
      await reload()
      emitWritingSkillsRefresh()
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const pipelineSkills = useMemo(
    () => skills.filter(skill => !isAgentOnlyWritingSkill(skill.writingSkill)),
    [skills],
  )
  const compatibleSkills = pipelineSkills.filter(skill => skill.writingSkill.compatible && languageFits(skill))

  const lineChoices = (() => {
    const counts = new Map<string, number>()
    for (const skill of compatibleSkills) {
      if (skill.writingSkill.metadata.retired) continue
      if ((skill.writingSkill.metadata.kind ?? 'guidance') !== 'guidance') continue
      const label = skillFacetKey(skill, text, true)
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    if (counts.size <= 1) return []
    const isBuiltIn = (label: string) => label === text('内置 Skill', 'Built-in')
    const isLoose = (label: string) => label.startsWith(text('散件', 'Loose'))
    return [...counts.entries()]
      .sort(([left, leftCount], [right, rightCount]) => {
        if (isBuiltIn(left) !== isBuiltIn(right)) return isBuiltIn(left) ? 1 : -1
        if (isLoose(left) !== isLoose(right)) return isLoose(left) ? 1 : -1
        return rightCount - leftCount || left.localeCompare(right, 'zh')
      })
      .map(([label, count]) => ({ label, count }))
  })()

  const facetsActive = lengthFilter !== 'all' || lineFilter !== 'all'
  const allMethodSkills = compatibleSkills.filter(skill =>
    !skill.writingSkill.metadata.retired
    && !skill.writingSkill.metadata.supersededBy
    && (skill.writingSkill.metadata.kind ?? 'guidance') === 'guidance')
  const hiddenByFacets = facetsActive
    ? allMethodSkills.filter(skill => !matchesSkillFacets(skill, lengthFilter, lineFilter, text)).length
    : 0

  const archivedCount = useMemo(() => pipelineSkills.filter(skill => {
    const meta = skill.writingSkill.metadata
    const boundHere = WRITING_SKILL_PURPOSES.some(purpose =>
      bindings[purpose]?.guidance === skill.skillId || bindings[purpose]?.style === skill.skillId)
    return !boundHere && languageFits(skill) && (Boolean(meta.retired) || Boolean(meta.supersededBy?.length))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }).length, [pipelineSkills, bindings, writingLanguage])

  const libraryGroups = useMemo(() => {
    const buckets = new Map<string, LoadedSkill[]>()
    for (const skill of pipelineSkills) {
      if (!matchesSkillQuery(skill, skillQuery)) continue
      if (!matchesSkillFacets(skill, lengthFilter, lineFilter, text)) continue
      const meta = skill.writingSkill.metadata
      const boundHere = WRITING_SKILL_PURPOSES.some(purpose =>
        bindings[purpose]?.guidance === skill.skillId || bindings[purpose]?.style === skill.skillId)
      if (!languageFits(skill) && !boundHere) continue
      if (!showArchived && !boundHere && (meta.retired || meta.supersededBy?.length)) continue
      const key = skillFacetKey(skill, text, true)
      const bucket = buckets.get(key) ?? []
      bucket.push(skill)
      buckets.set(key, bucket)
    }
    const rank = (label: string) => label === text('内置 Skill', 'Built-in') ? 0
      : label.startsWith(text('散件', 'Loose')) ? 2 : 1
    const STAGE_ORDER: Record<string, number> = { planning: 0, drafting: 1, review: 2, refinement: 3 }
    const sortWithinGroup = (left: LoadedSkill, right: LoadedSkill) => {
      const leftSeries = left.writingSkill.metadata.series ?? ''
      const rightSeries = right.writingSkill.metadata.series ?? ''
      const leftHasStep = left.writingSkill.metadata.step !== undefined
      const rightHasStep = right.writingSkill.metadata.step !== undefined
      if (leftHasStep !== rightHasStep) return leftHasStep ? -1 : 1
      if (leftHasStep && leftSeries !== rightSeries) {
        return leftSeries.localeCompare(rightSeries, 'zh')
      }
      const stageDiff = (STAGE_ORDER[left.writingSkill.metadata.stage ?? 'planning'] ?? 9)
        - (STAGE_ORDER[right.writingSkill.metadata.stage ?? 'planning'] ?? 9)
      if (stageDiff) return stageDiff
      const leftStep = left.writingSkill.metadata.step ?? Number.MAX_SAFE_INTEGER
      const rightStep = right.writingSkill.metadata.step ?? Number.MAX_SAFE_INTEGER
      if (leftStep !== rightStep) return leftStep - rightStep
      return skillLabel(left).localeCompare(skillLabel(right), 'zh')
    }
    return [...buckets.entries()]
      .sort(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right, 'zh'))
      .map(([label, entries]) => ({ label, skills: [...entries].sort(sortWithinGroup) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pipelineSkills, skillQuery, text, writingLanguage, bindings, lengthFilter, lineFilter, showArchived])

  const visiblePurposes = CREATOR_PRIMARY_PURPOSES.filter(purpose => !BINDING_UI_LIVES_ELSEWHERE.has(purpose))
  const secondaryPurposes = useMemo(() => {
    const legacyBound = (['generate-plot-architecture'] as const).filter(
      purpose => Boolean(bindings[purpose]?.guidance || bindings[purpose]?.style),
    )
    return [...CREATOR_SECONDARY_PURPOSES, ...legacyBound].filter(purpose => !BINDING_UI_LIVES_ELSEWHERE.has(purpose))
  }, [bindings])
  const hasBoundSecondary = secondaryPurposes.some(
    purpose => Boolean(bindings[purpose]?.guidance || bindings[purpose]?.style),
  )
  const [prevHasBoundSecondary, setPrevHasBoundSecondary] = useState(hasBoundSecondary)
  if (hasBoundSecondary !== prevHasBoundSecondary) {
    setPrevHasBoundSecondary(hasBoundSecondary)
    if (hasBoundSecondary) setShowAdvancedSlots(true)
  }

  useEffect(() => {
    if (!scrollTarget) return
    const target = scrollTarget.purpose
      ? bindingsSectionRef.current?.querySelector<HTMLElement>(`[data-binding-purpose="${scrollTarget.purpose}"]`)
      : bindingsSectionRef.current
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
    if (!scrollTarget.purpose) return
    const timer = window.setTimeout(() => {
      setHighlightedPurpose(current => (current === scrollTarget.purpose ? null : current))
    }, 1800)
    return () => window.clearTimeout(timer)
  }, [scrollTarget, showAdvancedSlots])

  useEffect(() => {
    if (settingsFocusTarget === 'preset-packs') {
      useLayoutStore.getState().clearSettingsFocusTarget()
    }
  }, [settingsFocusTarget])

  useEffect(() => {
    if (!highlightPresetPacks) return
    const target = presetPacksRef.current
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    const timer = window.setTimeout(() => {
      setHighlightPresetPacks(false)
    }, 1800)
    return () => window.clearTimeout(timer)
  }, [highlightPresetPacks, presetPacks.length, outdatedBundled.length])

  const outdatedSkillIds = useMemo(
    () => new Set(outdatedBundled.map(item => item.skillId)),
    [outdatedBundled],
  )
  const importExpanded = manualImportOpen || candidate !== null || sourceUrl.trim() !== ''

  const locateBinding = (purpose: WritingSkillPurpose | null) => {
    if (purpose && BINDING_UI_LIVES_ELSEWHERE.has(purpose)) {
      const stage = FIELD_PURPOSE_DISPLAY_STAGE[purpose] ?? 'setup'
      navigate({ kind: 'stage', stage })
      return
    }
    if (purpose && secondaryPurposes.includes(purpose)) {
      setShowAdvancedSlots(true)
    }
    setHighlightedPurpose(purpose)
    setScrollTarget(previous => ({ purpose, seq: (previous?.seq ?? 0) + 1 }))
  }
  const boundCount = visiblePurposes.reduce((sum, purpose) =>
    sum + (['guidance', 'style'] as const).filter(kind => bindings[purpose]?.[kind]).length, 0)
  const totalBoundIncludingSecondary = WRITING_SKILL_PURPOSES.reduce((sum, purpose) =>
    sum + (['guidance', 'style'] as const).filter(kind => bindings[purpose]?.[kind]).length, 0)
  const slotTotal = visiblePurposes.length * 2
  const packStatuses = useMemo(() => {
    if (!projectSession) return {}
    const out: Record<string, PresetPackInspection> = {}
    for (const pack of presetPacks) {
      if (pack.installedCount <= 0) continue
      out[pack.id] = inspectPresetPackStatus(pack.skillIds, skills, bindings, writingLanguage)
    }
    return out
  }, [projectSession, presetPacks, skills, bindings, writingLanguage])

  const allExpanded = libraryGroups.length > 0
    && libraryGroups.every(group => !collapsedGroups.includes(group.label))

  const slotOptions = (purpose: WritingSkillPurpose, kind: WritingSkillKind) => {
    const bound = bindings[purpose]?.[kind]
    const pipelineOrBound = bound
      ? skills.filter(skill => !isAgentOnlyWritingSkill(skill.writingSkill) || skill.skillId === bound)
      : pipelineSkills
    const candidates = pipelineOrBound
      .filter(skill => (skill.skillId === bound && !skill.writingSkill.reasons.includes('tool-dependency') ? languageFits(skill) : skill.writingSkill.compatible && languageFits(skill)))
      .filter(skill => (skill.writingSkill.metadata.kind ?? 'guidance') === kind)
      .filter(skill => !skill.writingSkill.metadata.supersededBy || bound === skill.skillId)
      .filter(skill => !skill.writingSkill.metadata.retired || bound === skill.skillId)
      .filter(skill => matchesSkillQuery(skill, skillQuery, bound))
      .filter(skill => matchesSkillFacets(skill, lengthFilter, lineFilter, text, bound))
    const applies = (skill: LoadedSkill) => appliesToPurpose(skill.writingSkill.metadata, purpose)
    return {
      applicable: candidates.filter(applies),
      boundButInactive: candidates.filter(skill => skill.skillId === bound && !applies(skill)),
      inactive: candidates.filter(skill => skill.skillId !== bound && !applies(skill)),
    }
  }

  const groupsForSlot = (purpose: WritingSkillPurpose, kind: WritingSkillKind) => {
    const { applicable, boundButInactive, inactive } = slotOptions(purpose, kind)
    const declared = applicable.filter(skill => skill.writingSkill.metadata.appliesTo?.length)
    const universal = applicable.filter(skill => !skill.writingSkill.metadata.appliesTo?.length)
      .sort((left, right) => skillLabel(left).localeCompare(skillLabel(right), 'zh'))
    const bindableAnyway = EMPTY_SLOT_BINDABLE.has(purpose)
    return {
      visible: [
        ...groupSkillsByLine(declared, text),
        ...(universal.length
          ? [{ label: text('其他 Skill（未声明步骤，每一步都注入）', 'Other skills (apply at every step)'), skills: universal }]
          : []),
        ...(boundButInactive.length
          ? [{ label: text('当前绑定（不会在这一步生效）', 'Currently bound (inactive at this step)'), skills: boundButInactive }]
          : []),
        ...(bindableAnyway && inactive.length
          ? [{
            label: text('可选（未声明适用这一步，但绑上会生效）', 'Available (not declared for this step, but will apply)'),
            skills: inactive.sort((left, right) => skillLabel(left).localeCompare(skillLabel(right), 'zh')),
          }]
          : []),
      ],
      inactive: !bindableAnyway && inactive.length
        ? [{
          label: text('其他（不会在这一步生效）', 'Others (inactive at this step)'),
          skills: inactive.sort((left, right) => skillLabel(left).localeCompare(skillLabel(right), 'zh')),
        }]
        : [],
      inactiveCount: bindableAnyway ? 0 : inactive.length,
    }
  }

  const bindingSelectAriaLabel = (purpose: WritingSkillPurpose, kind: WritingSkillKind) => text(
    `${PURPOSE_COPY[purpose][0]} ${KIND_COPY[kind][0]} Skill`,
    `${PURPOSE_COPY[purpose][1]} ${kind} skill`,
  )

  const renderBindingSelect = (purpose: WritingSkillPurpose, kind: WritingSkillKind, groups: {
    visible: Array<{ label: string; skills: LoadedSkill[] }>
    inactive: Array<{ label: string; skills: LoadedSkill[] }>
  }) => (
    <NativeSelect
      value={bindings[purpose]?.[kind] ?? ''}
      onChange={event => updateBinding(purpose, kind, event.target.value)}
      disabled={busy || !projectSession}
      aria-label={bindingSelectAriaLabel(purpose, kind)}
    >
      <option value="">{text('不启用', 'Disabled')}</option>
      {[...groups.visible, ...(expandedInactive.includes(purpose) ? groups.inactive : [])].map(group => (
        <optgroup key={group.label} label={`${group.label}（${group.skills.length}）`}>
          {group.skills.map(skill => (
            <option key={skill.skillId} value={skill.skillId}>
              {localizedSkillLabel(skill, text)}
              {skill.writingSkill.metadata.supersededBy
                ? skill.writingSkill.metadata.supersededKind === 'newer-version'
                  ? text('（旧版）', ' (older version)')
                  : text('（已拆分）', ' (pre-split)')
                : ''}
              {skill.writingSkill.metadata.appliesTo ? text('（仅指定步骤）', ' (specific steps only)') : ''}
              {skill.writingSkill.metadata.bindRecommendation === 'advisory'
                ? skill.writingSkill.metadata.advisoryReason === 'shape-conflict'
                  ? text('（格式冲突）', ' (format conflict)')
                  : text('（报告型）', ' (report)')
                : ''}
            </option>
          ))}
        </optgroup>
      ))}
    </NativeSelect>
  )

  const matchedCount = new Set(WRITING_SKILL_PURPOSES.flatMap(purpose =>
    (['guidance', 'style'] as const).flatMap(kind => {
      const { applicable, inactive } = slotOptions(purpose, kind)
      return [...applicable, ...inactive].map(skill => skill.skillId)
    }))).size

  const renderPurposeRow = (purpose: WritingSkillPurpose) => {
    const guidance = groupsForSlot(purpose, 'guidance')
    const style = groupsForSlot(purpose, 'style')
    const bindableAnyway = EMPTY_SLOT_BINDABLE.has(purpose)
    const empty = !skillQuery.trim()
      && !bindableAnyway
      && guidance.visible.length === 0
      && style.visible.length === 0
    return (
      <div
        key={purpose}
        data-purpose={purpose}
        data-binding-purpose={purpose}
        data-binding-highlighted={highlightedPurpose === purpose ? 'true' : undefined}
        className={`grid grid-cols-1 items-start gap-2 rounded-lg px-2 py-1.5 transition-colors sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_minmax(0,1fr)] sm:gap-3 ${
          highlightedPurpose === purpose
            ? 'bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]'
            : 'hover:bg-[var(--color-hover)]'
        }`}
      >
        <div className="min-w-0 text-xs leading-5 text-[var(--color-text-secondary)]">
          <div className="truncate" title={purposeCopy(text, purpose)}>{purposeCopy(text, purpose)}</div>
          <div className="truncate font-mono text-[0.62rem] text-[var(--color-text-muted)]">{purpose}</div>
        </div>
        {empty ? (
          <>
            <div className="col-span-2">
              <NativeSelect
                value=""
                disabled
                aria-label={bindingSelectAriaLabel(purpose, 'guidance')}
              >
                <option value="">{text('没有适用的 Skill', 'No applicable skill')}</option>
              </NativeSelect>
            </div>
            <p className="col-span-3 text-[0.68rem] leading-4 text-[var(--color-text-muted)]">
              {emptySlotReason(text, purpose)}
            </p>
          </>
        ) : (['guidance', 'style'] as const).map(kind => (
          <div key={kind} className="space-y-1">
            {renderBindingSelect(purpose, kind, kind === 'guidance' ? guidance : style)}
            {kind === 'guidance' && purpose === 'generate-plot-architecture' && (
              <p className="text-[0.68rem] leading-4 text-[var(--warn)]" data-legacy-purpose>
                {text(
                  '新书的情节大纲已统一走上方的「情节大纲」格（plot-outline:chapter），并会自动兼容旧版批处理。建议改绑上方主槽位。',
                  'New books use the unified “Plot outline” slot above (plot-outline:chapter), which also covers legacy batch calls.',
                )}
              </p>
            )}
          </div>
        ))}
        {!empty && bindableAnyway && (
          <p className="col-span-3 text-[0.68rem] leading-4 text-[var(--color-text-muted)]">
            {emptySlotReason(text, purpose)}
          </p>
        )}
        {!empty && (guidance.inactiveCount + style.inactiveCount) > 0 && (
          <div className="col-span-3 -mt-0.5">
            <button
              type="button"
              className="text-[0.68rem] text-[var(--color-text-muted)] underline-offset-2 hover:underline"
              onClick={() => setExpandedInactive(previous => previous.includes(purpose)
                ? previous.filter(entry => entry !== purpose)
                : [...previous, purpose])}
            >
              {expandedInactive.includes(purpose)
                ? text('收起不适用的 Skill', 'Hide inactive skills')
                : text(
                  `显示 ${guidance.inactiveCount + style.inactiveCount} 份不适用的`,
                  `Show ${guidance.inactiveCount + style.inactiveCount} inactive`,
                )}
            </button>
          </div>
        )}
        {(() => {
          const bound = bindings[purpose]?.guidance ?? bindings[purpose]?.style
          if (!bound) return null
          const skill = skills.find(entry => entry.skillId === bound)
          const supersededBy = skill?.writingSkill.metadata.supersededBy
          if (!supersededBy?.length) return null
          const label = (id: string) =>
            skills.find(entry => entry.skillId === id)?.metadata.displayName ?? id
          return (
            <p className="col-span-3 break-words text-xs leading-5 text-[var(--color-warning-text)]">
              {skill?.writingSkill.metadata.supersededKind === 'newer-version'
                ? text(
                  `当前绑的是旧版，已有更新版本：${supersededBy.map(label).join('、')}`,
                  `The bound skill is an older version; a newer one exists: ${supersededBy.map(label).join(', ')}`,
                )
                : text(
                  `当前绑的是拆分前版本，内容含两条分支。建议改绑其中一份：${supersededBy.join('、')}`,
                  `The bound skill is the pre-split version and contains both branches. Rebind one of: ${supersededBy.join(', ')}`,
                )}
            </p>
          )
        })()}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {outdatedBundled.length > 0 && (
        <div
          role="status"
          data-outdated-bundled-banner
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--warn-soft)] px-4 py-3"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0 text-[var(--warn)]" />
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-[var(--warn)]">
                {text(
                  `检测到 ${outdatedBundled.length} 份已安装的内置 Skill 有新版`,
                  `${outdatedBundled.length} installed built-in ${pluralEn(outdatedBundled.length, 'skill')} ${pluralEn(outdatedBundled.length, 'has', 'have')} updates`,
                )}
              </p>
              <p className="text-xs leading-5 text-[var(--color-text-secondary)]">
                {text(
                  '包含角色名单等新版本步骤适配更新；更新仅刷新 Skill 文件，不会改写本书已有绑定。',
                  'Includes updated step bindings such as character roster. Updating refreshes only the skill files and preserves your existing book bindings.',
                )}
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void syncAllOutdatedBundled()}>
            <RefreshCw size={12} aria-hidden className={busy ? 'animate-spin' : ''} />
            {text(`更新全部旧版 (${outdatedBundled.length})`, `Update all outdated (${outdatedBundled.length})`)}
          </Button>
        </div>
      )}

      {projectSession && project && (
        <BookActiveSkillsOverview
          projectName={project.name}
          bindings={bindings}
          skills={skills}
          busy={busy}
          onClearAll={clearAllBookBindings}
          onUnbindSlot={(purpose, kind) => void updateBinding(purpose, kind, '')}
          onLocateSlot={purpose => locateBinding(purpose)}
        />
      )}

      <div
        ref={presetPacksRef}
        data-preset-packs-highlighted={highlightPresetPacks ? 'true' : undefined}
        className={highlightPresetPacks ? 'rounded-xl ring-2 ring-[var(--accent)] transition-shadow' : undefined}
      >
        <SkillPresetPacksSection
          packs={presetPacks}
          busy={busy}
          hasProject={Boolean(projectSession)}
          projectName={project?.name}
          packStatuses={packStatuses}
          boundSlotTotal={totalBoundIncludingSecondary}
          onInstallPack={installPresetPack}
          onApplyPack={applyPresetPack}
          onClearAllBindings={clearAllBookBindings}
        />
      </div>

      <section className="space-y-3" aria-labelledby="writing-skill-source-title">
        <div className="overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div className="min-w-0 flex-1">
              <h3 id="writing-skill-source-title" className="text-xs font-semibold text-[var(--color-text)]">
                {text('导入写作 Skill（本机 / GitHub）', 'Import a writing skill (local / GitHub)')}
              </h3>
              <p className="mt-0.5 text-[0.68rem] leading-4 text-[var(--color-text-muted)]">
                {text(
                  '仅当需要导入第三方或自制 SKILL.md 时使用；支持单文件、文件夹或 GitHub 链接。',
                  'Only needed for third-party or custom SKILL.md files; supports a file, folder, or GitHub URL.',
                )}
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={importExpanded}
              data-toggle-manual-import
              disabled={candidate !== null}
              onClick={() => setManualImportOpen(previous => !previous)}
            >
              <ChevronDown size={13} aria-hidden className={importExpanded ? '' : '-rotate-90 text-[var(--color-text-muted)]'} />
              {importExpanded
                ? text('收起导入区', 'Hide import')
                : text('导入本机 / GitHub Skill', 'Import local / GitHub skill')}
            </Button>
          </div>
          {importExpanded && (
            <div className="border-t border-[var(--color-border)]">
              <div className="flex flex-wrap items-center gap-3 p-4">
                <FolderOpen size={18} aria-hidden className="shrink-0 text-[var(--color-text-secondary)]" />
                <div className="min-w-0 flex-1 basis-48">
                  <div className="text-sm font-medium text-[var(--color-text)]">{text('本机 Skill', 'Local skill')}</div>
                  <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                    {text(
                      `Skill 文件夹或单个 .md 文件，合并后不超过 ${MAX_WRITING_SKILL_BYTES / 1024} KiB`,
                      `A skill folder or a single .md file, up to ${MAX_WRITING_SKILL_BYTES / 1024} KiB after merging`,
                    )}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => pickLocal('folder')} disabled={busy}>
                    <FolderOpen size={13} aria-hidden />
                    {text('选择文件夹', 'Choose folder')}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => pickLocal('file')} disabled={busy}>
                    <FileText size={13} aria-hidden />
                    {text('选择文件', 'Choose file')}
                  </Button>
                </div>
              </div>
              <div className="space-y-2 border-t border-[var(--color-border)] p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--color-text-secondary)]">
                  <Link2 size={13} aria-hidden />
                  {text('从 GitHub 导入', 'Import from GitHub')}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1 basis-48">
                    <Input
                      value={sourceUrl}
                      onChange={event => setSourceUrl(event.target.value)}
                      placeholder="https://github.com/owner/repository"
                      aria-label={text('GitHub Skill 地址', 'GitHub skill URL')}
                      className="w-full"
                    />
                  </div>
                  <Button variant="outline" size="sm" onClick={inspectSource} disabled={busy || !sourceUrl.trim()}>
                    <RefreshCw size={13} aria-hidden className={busy ? 'animate-spin' : ''} />
                    {text('只读检查', 'Inspect')}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
        {candidate && <CandidateCard candidate={candidate} busy={busy} onInstall={installCandidate} />}
        {error && <p role="alert" className="text-xs text-[var(--color-error-text)]">{error}</p>}
      </section>

      <section ref={bindingsSectionRef} className="space-y-3" aria-labelledby="writing-skill-bindings-title">
        <div>
          <h3 id="writing-skill-bindings-title" className="text-sm font-semibold text-[var(--color-text)]">
            {text('写作注入点绑定', 'Writing injection point bindings')}
          </h3>
          <p className="mt-1 text-xs leading-5 text-[var(--color-text-muted)]">
            {projectSession
              ? text(
                '流程里的每一步（注入点）各有一格方法档（怎么组织、守住哪些事实）和一个风格档（只改语体）。工作流启动时会冻结当次内容。下拉默认只列声明了适用这一步的 Skill；其余收在「其他（不会在这一步生效）」里，绑了也不会被这一步使用。',
                'Each step (injection point) in the workflow has one method slot (how to organise, which facts to keep) and one style slot (prose only). Content is frozen when the workflow starts. The selects list only skills that declare this step; the rest sit under “Others (inactive at this step)” and are skipped even if bound.',
              )
              : text('请先打开项目再绑定 Skill。', 'Open a project to bind skills.')}
          </p>
        </div>
        {projectSession && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 basis-56">
              <Input
                value={skillQuery}
                onChange={event => setSkillQuery(event.target.value)}
                placeholder={text('按名字或标签筛选（题材、长篇/短篇、语体）', 'Filter by name or tag (genre, length, voice)')}
                aria-label={text('筛选 Skill', 'Filter skills')}
                className="w-full"
              />
            </div>
            {skillQuery.trim() && (
              <span className="text-xs text-[var(--color-text-muted)]">
                {text(`${matchedCount} 份匹配`, `${matchedCount} matching`)}
              </span>
            )}
            {skillQuery && (
              <Button variant="ghost" size="sm" onClick={() => setSkillQuery('')}>
                {text('清除', 'Clear')}
              </Button>
            )}
          </div>
        )}
        {projectSession && (
          <div className="space-y-2 rounded-lg bg-[var(--color-hover)] px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[0.7rem] text-[var(--color-text-muted)]">{text('篇幅', 'Length')}</span>
              <SegmentedControl
                label={text('按篇幅筛选', 'Filter by length')}
                value={lengthFilter}
                onChange={setLengthFilter}
                options={LENGTH_OPTIONS.map(([value, zh, en]) => ({ value, label: text(zh, en) }))}
              />
            </div>
            {lineChoices.length > 0 && (
              <div className="flex flex-wrap items-start gap-2">
                <span className="pt-1.5 text-[0.7rem] text-[var(--color-text-muted)] shrink-0">{text('产品线', 'Line')}</span>
                <div className="min-w-0 flex-1">
                  <SegmentedControl
                    label={text('按产品线筛选', 'Filter by product line')}
                    value={lineFilter}
                    onChange={setLineFilter}
                    wrap
                    options={[
                      { value: 'all', label: text('全部', 'All') },
                      ...lineChoices.map(choice => ({ value: choice.label, label: `${choice.label} ${choice.count}` })),
                    ]}
                  />
                </div>
              </div>
            )}
            {facetsActive && (
              <div className="flex flex-wrap items-center gap-2 text-[0.7rem] text-[var(--color-text-muted)]">
                <span>
                  {hiddenByFacets > 0
                    ? text(`筛掉了 ${hiddenByFacets} 份方法档`, `${hiddenByFacets} method skills filtered out`)
                    : text('没有筛掉任何方法档', 'Nothing filtered out')}
                </span>
                <Button variant="ghost" size="sm" onClick={() => { setLengthFilter('all'); setLineFilter('all') }}>
                  {text('重置筛选', 'Reset filters')}
                </Button>
              </div>
            )}
          </div>
        )}
        {projectSession && activeProjectRuns.length > 0 && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-hover)] px-3 py-2 text-xs leading-5 text-[var(--color-warning-text)]"
          >
            <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>
              {text(
                `当前有 ${activeProjectRuns.length} 个任务正在执行（${activeProjectRuns.map(run => `「${run.title}」`).join('、')}）：运行中的任务会严格沿用启动时冻结的 Skill 与模型快照，此处修改将在下一次新启动任务时生效。`,
                `${activeProjectRuns.length} workflow run(s) active (${activeProjectRuns.map(run => `"${run.title}"`).join(', ')}): active runs keep the Skill & model snapshot frozen at start; edits here apply to future launches.`,
              )}
            </span>
          </div>
        )}
        {projectSession && totalBoundIncludingSecondary > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--color-hover)] px-3 py-2">
            <span className="text-xs text-[var(--color-text-secondary)]">
              {text(`当前绑了 ${boundCount} 格（共 ${slotTotal} 格）`, `${boundCount} of ${slotTotal} slots bound`)}
            </span>
            <span className="flex-1" />
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={async () => {
                if (!projectSession) return
                if (!await confirmAction(text(
                  `解除当前项目全部 ${totalBoundIncludingSecondary} 格 Skill 绑定？已装进应用的 Skill 不会被删除。`,
                  `Unbind all ${totalBoundIncludingSecondary} slots in this project? Installed skills are not deleted.`,
                ), { title: text('解除全部绑定', 'Unbind all') })) return
                setBusy(true)
                setError(null)
                try {
                  for (const purpose of WRITING_SKILL_PURPOSES) {
                    for (const kind of ['guidance', 'style'] as const) {
                      if (bindings[purpose]?.[kind]) await saveWritingSkillBinding(projectSession, purpose, kind, null)
                    }
                  }
                  setBindings({})
                  selfEmitRef.current = true
                  try {
                    globalEventBus.emit('REFRESH_RESOURCE', {
                      resources: ['writingSkills'],
                      projectPath: projectSession.projectPath,
                      projectSession,
                    })
                  } finally {
                    selfEmitRef.current = false
                  }
                } catch (cause) {
                  setError(displayedErrorMessage(currentInterfaceLocale(), cause))
                } finally {
                  setBusy(false)
                }
              }}
            >
              {text('全部解除', 'Unbind all')}
            </Button>
          </div>
        )}
        <div className="space-y-3">
          {WRITING_SKILL_STAGES.map(stage => {
            const stagePurposes = visiblePurposes.filter(
              purpose => writingSkillStageOfPurpose(purpose) === stage,
            )
            if (stagePurposes.length === 0) return null
            return (
              <div key={stage} className="space-y-2">
                <div className="text-xs font-semibold text-[var(--color-text)]">{stageCopy(text, stage)}</div>
                {stagePurposes.map(renderPurposeRow)}
              </div>
            )
          })}
          {secondaryPurposes.length > 0 && (
            <div className="space-y-2 border-t border-[var(--color-border)] pt-2">
              <button
                type="button"
                className="flex items-center gap-1.5 text-xs font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text)]"
                aria-expanded={showAdvancedSlots}
                onClick={() => setShowAdvancedSlots(previous => !previous)}
              >
                <ChevronDown
                  size={13}
                  aria-hidden
                  className={showAdvancedSlots ? '' : '-rotate-90 text-[var(--color-text-muted)]'}
                />
                {showAdvancedSlots
                  ? text('收起高级注入点（导入反推 / 细粒度微调）', 'Hide advanced injection points')
                  : text(`显示高级注入点（导入反推 / 按审稿意见精修，${secondaryPurposes.length} 步）`, `Show advanced injection points (${secondaryPurposes.length})`)}
              </button>
              {showAdvancedSlots && (
                <div className="space-y-2">
                  {secondaryPurposes.map(renderPurposeRow)}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <SkillLibrarySection
        skills={skills}
        allSkills={skills}
        libraryGroups={libraryGroups}
        bindings={bindings}
        outdatedSkillIds={outdatedSkillIds}
        writingLanguage={writingLanguage}
        hasProject={Boolean(projectSession)}
        skillQuery={skillQuery}
        matchedCount={matchedCount}
        archivedCount={archivedCount}
        showArchived={showArchived}
        collapsedGroups={collapsedGroups}
        allExpanded={allExpanded}
        busy={busy}
        onToggleArchived={() => setShowArchived(previous => !previous)}
        onToggleExpandAll={() => setCollapsedGroups(allExpanded ? libraryGroups.map(group => group.label) : [])}
        onToggleGroup={label => setCollapsedGroups(previous => previous.includes(label)
          ? previous.filter(item => item !== label)
          : [...previous, label])}
        onUninstall={uninstall}
        onLocateBinding={locateBinding}
      />
    </div>
  )
}
