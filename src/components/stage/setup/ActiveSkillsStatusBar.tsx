import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Layers } from 'lucide-react'
import type { ProjectSessionContext, WritingSkillPresetPackSummary } from '../../../shared/ipc-channels'
import { globalEventBus } from '../../../shared/event-bus'
import { projectSessionContextFromProject, sameProjectSessionContext } from '../../../shared/project-session-context'
import { pluralEn } from '../../../shared/plural-en'
import { resolveWritingLanguage } from '../../../shared/writing-language'
import { WRITING_SKILL_PURPOSES } from '../../../shared/writing-skills'
import { ipc } from '../../../services/ipc-client'
import { skillRegistry, type LoadedSkill } from '../../../services/agent/skill-registry'
import {
  inspectPresetPackStatus,
  loadWritingSkillBindings,
  type WritingSkillBindingFileV3,
} from '../../../services/agent/writing-skill-bindings'
import { useLayoutStore } from '../../../stores/layout-store'
import { useLocaleStore } from '../../../stores/locale-store'
import { useProjectStore } from '../../../stores/project-store'

interface ActiveSkillsSummary {
  boundCount: number
  matchedPackTitle: string | null
  exactMatch: boolean
}

function summarizeActiveSkills(
  bindings: WritingSkillBindingFileV3['bindings'],
  skills: readonly LoadedSkill[],
  packs: readonly WritingSkillPresetPackSummary[],
  writingLanguage: ReturnType<typeof resolveWritingLanguage>,
  text: (zhCN: string, enUS: string) => string,
): ActiveSkillsSummary {
  const boundCount = WRITING_SKILL_PURPOSES.reduce(
    (sum, purpose) => sum + (['guidance', 'style'] as const).filter(kind => Boolean(bindings[purpose]?.[kind])).length,
    0,
  )
  if (boundCount === 0 || packs.length === 0) {
    return { boundCount, matchedPackTitle: null, exactMatch: false }
  }
  let best: { title: string; ratio: number; matched: number; exact: boolean } | null = null
  for (const pack of packs) {
    if (pack.installedCount <= 0) continue
    const status = inspectPresetPackStatus(pack.skillIds, skills, bindings, writingLanguage)
    if (status.totalSlots <= 0 || status.matchedSlots <= 0) continue
    const ratio = status.matchedSlots / status.totalSlots
    const exact = status.matchedSlots === status.totalSlots
    if (!exact && status.matchedSlots < Math.ceil(status.totalSlots / 2)) continue
    if (!best || Number(exact) > Number(best.exact) || (exact === best.exact && (ratio > best.ratio || status.matchedSlots > best.matched))) {
      best = {
        title: text(pack.title.zhCN, pack.title.enUS),
        ratio,
        matched: status.matchedSlots,
        exact,
      }
    }
  }
  return {
    boundCount,
    matchedPackTitle: best?.title ?? null,
    exactMatch: best?.exact ?? false,
  }
}

/**
 * 作品侧只读 Skill 生效状态条（不放编辑控件，点击直达设置页写作 Skills 分区）。
 */
export function ActiveSkillsStatusBar() {
  const text = useLocaleStore(state => state.text)
  const project = useProjectStore(state => state.currentProject)
  const projectId = project?.id
  const projectPath = project?.path
  const sessionLease = project?.sessionLease
  const projectSession = useMemo(
    () => (projectId && projectPath && sessionLease
      ? projectSessionContextFromProject({ id: projectId, path: projectPath, sessionLease })
      : null),
    [projectId, projectPath, sessionLease],
  )
  const writingLanguage = resolveWritingLanguage(project?.novelConfig?.writingLanguage)

  const [bindings, setBindings] = useState<WritingSkillBindingFileV3['bindings']>({})
  const [skills, setSkills] = useState<LoadedSkill[]>([])
  const [packs, setPacks] = useState<WritingSkillPresetPackSummary[]>([])
  const [outdatedCount, setOutdatedCount] = useState(0)
  const sessionKey = projectSession ? `${projectId}:${projectPath}:${sessionLease}` : ''
  const [prevSessionKey, setPrevSessionKey] = useState(sessionKey)
  if (sessionKey !== prevSessionKey) {
    setPrevSessionKey(sessionKey)
    if (!sessionKey) {
      setBindings({})
      setSkills([])
      setPacks([])
      setOutdatedCount(0)
    }
  }

  const isMountedRef = useRef(true)
  useEffect(() => {
    isMountedRef.current = true
    return () => { isMountedRef.current = false }
  }, [])

  const applySkillData = useCallback((
    session: ProjectSessionContext,
    isCancelled: () => boolean,
  ) => {
    void (async () => {
      try {
        await skillRegistry.loadAllShared()
        if (!isCancelled()) setSkills(skillRegistry.listAll())
      } catch { /* degraded gracefully in headless/unit mocks */ }
      try {
        const loaded = await loadWritingSkillBindings(session)
        if (!isCancelled()) setBindings(loaded.bindings)
      } catch {
        if (!isCancelled()) setBindings({})
      }
      try {
        const loadedPacks = await ipc.invoke('skills:list-presets')
        if (!isCancelled() && Array.isArray(loadedPacks)) setPacks(loadedPacks)
      } catch { /* optional in test stubs */ }
      try {
        const loadedOutdated = await ipc.invoke('skills:list-outdated-bundled')
        if (!isCancelled() && Array.isArray(loadedOutdated)) setOutdatedCount(loadedOutdated.length)
      } catch { /* optional in test stubs */ }
    })()
  }, [])

  useEffect(() => {
    if (!projectSession) return
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) applySkillData(projectSession, () => cancelled)
    })
    return () => { cancelled = true }
  }, [applySkillData, projectSession])

  useEffect(() => {
    if (!projectSession) return
    let cancelled = false
    const unsubscribe = globalEventBus.on('REFRESH_RESOURCE', payload => {
      if (!sameProjectSessionContext(projectSession, payload.projectSession)) return
      if (payload.resources.includes('all') || payload.resources.includes('writingSkills')) {
        applySkillData(projectSession, () => cancelled || !isMountedRef.current)
      }
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [applySkillData, projectSession])

  const summary = useMemo(
    () => summarizeActiveSkills(bindings, skills, packs, writingLanguage, text),
    [bindings, skills, packs, writingLanguage, text],
  )

  if (!projectSession || !project) return null

  return (
    <div
      className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--rule-strong)] bg-[var(--paper)] px-2.5 py-1 text-[0.72rem] text-[var(--ink-2)]"
      data-active-skills-bar
    >
      <Layers size={13} aria-hidden="true" className="shrink-0 text-[var(--ink-3)]" />
      {summary.boundCount > 0 ? (
        <span>
          {text(
            `当前作品已启用 ${summary.boundCount} 项写作 Skill`,
            `${summary.boundCount} writing skill${summary.boundCount === 1 ? '' : 's'} active`,
          )}
          {summary.matchedPackTitle && (
            <span className="text-[var(--ink-3)]">
              {summary.exactMatch
                ? text(`（匹配：${summary.matchedPackTitle}）`, ` (pack: ${summary.matchedPackTitle})`)
                : text(`（主方案：${summary.matchedPackTitle}）`, ` (mostly: ${summary.matchedPackTitle})`)}
            </span>
          )}
        </span>
      ) : (
        <span className="text-[var(--ink-3)]">
          {text('当前作品尚未绑定写作 Skill', 'No writing skills bound to this book yet')}
        </span>
      )}
      {outdatedCount > 0 && (
        <>
          <span aria-hidden="true" className="text-[var(--ink-3)]">·</span>
          <span className="font-medium text-[var(--warn)]" data-active-skills-outdated>
            {text(
              `${outdatedCount} 份旧版可更新`,
              `${outdatedCount} outdated ${pluralEn(outdatedCount, 'skill')}`,
            )}
          </span>
        </>
      )}
      <span aria-hidden="true" className="text-[var(--ink-3)]">·</span>
      <button
        type="button"
        className="font-medium text-[var(--accent)] underline-offset-2 hover:underline"
        onClick={() => useLayoutStore.setState({
          settingsOpen: true,
          settingsSection: 'skills',
          ...(summary.boundCount === 0 || outdatedCount > 0 ? { settingsFocusTarget: 'preset-packs' as const } : {}),
        })}
      >
        {outdatedCount > 0
          ? text('去更新 / 管理', 'Update / manage')
          : summary.boundCount > 0
            ? text('查看 / 切换', 'View / switch')
            : text('套用预设包 / 挑选', 'Apply preset / choose')}
      </button>
    </div>
  )
}
