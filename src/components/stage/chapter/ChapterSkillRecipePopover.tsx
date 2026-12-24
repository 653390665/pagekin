import { useEffect, useMemo, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { skillRegistry, type LoadedSkill } from '../../../services/agent/skill-registry'
import { loadWritingSkillBindings, type WritingSkillBindingFileV3 } from '../../../services/agent/writing-skill-bindings'
import { ipc } from '../../../services/ipc-client'
import { globalEventBus } from '../../../shared/event-bus'
import { pluralEn } from '../../../shared/plural-en'
import { projectSessionContextFromProject, sameProjectSessionContext } from '../../../shared/project-session-context'
import { resolveWritingLanguage } from '../../../shared/writing-language'
import { purposeAcceptsSkillAppliesTo } from '../../../shared/writing-skills'
import { useLocaleStore } from '../../../stores/locale-store'
import { useProjectStore } from '../../../stores/project-store'
import { Button } from '../../ui/Button'
import { useAnchoredLayer } from '../../ui/use-anchored-layer'
import { FieldSkillPicker } from '../setup/FieldSkillPicker'
import { evaluateChapterRecipeWarnings } from './chapter-skill-recipe-warnings'

const DRAFT_RECIPE_SLOTS = [
  ['chapter-draft', 'guidance'],
  ['chapter-draft', 'style'],
] as const

const WRITTEN_RECIPE_SLOTS = [
  ...DRAFT_RECIPE_SLOTS,
  ['review-chapter', 'guidance'],
  ['refine-from-review', 'guidance'],
  ['refine-draft', 'guidance'],
  ['refine-draft', 'style'],
] as const

const DRAFT_PURPOSES = ['chapter-draft'] as const
const WRITTEN_PURPOSES = ['chapter-draft', 'review-chapter', 'refine-from-review', 'refine-draft'] as const

/**
 * 正文阶段就地查看并切换写作配方（方法档 + 语体风格），无需跳出正文去全局设置页改绑。
 */
export default function ChapterSkillRecipePopover({ variant }: { variant: 'draft' | 'written' }) {
  const text = useLocaleStore(s => s.text)
  const project = useProjectStore(s => s.currentProject)
  const projectId = project?.id
  const projectPath = project?.path
  const sessionLease = project?.sessionLease
  const writingLanguage = resolveWritingLanguage(project?.novelConfig?.writingLanguage)
  const projectSession = useMemo(
    () => (projectId && projectPath && sessionLease
      ? projectSessionContextFromProject({ id: projectId, path: projectPath, sessionLease })
      : null),
    [projectId, projectPath, sessionLease],
  )
  const [bindings, setBindings] = useState<WritingSkillBindingFileV3['bindings']>({})
  const [skills, setSkills] = useState<LoadedSkill[]>([])
  const [outdatedCount, setOutdatedCount] = useState(0)
  const sessionKey = projectSession ? `${projectId}:${projectPath}:${sessionLease}` : ''
  const [prevSessionKey, setPrevSessionKey] = useState(sessionKey)
  if (sessionKey !== prevSessionKey) {
    setPrevSessionKey(sessionKey)
    setBindings({})
    setSkills([])
    setOutdatedCount(0)
  }

  useEffect(() => {
    if (!projectSession) return
    let cancelled = false
    const relevantPurposes = variant === 'written' ? WRITTEN_PURPOSES : DRAFT_PURPOSES
    const refresh = () => {
      void loadWritingSkillBindings(projectSession)
        .then(loaded => { if (!cancelled) setBindings(loaded.bindings) })
        .catch(() => { if (!cancelled) setBindings({}) })
      void Promise.resolve()
        .then(() => ipc.invoke('skills:list-outdated-bundled'))
        .then(items => {
          if (cancelled) return
          if (!Array.isArray(items)) {
            setOutdatedCount(0)
            return
          }
          const matched = items.filter(item =>
            (!item.language || item.language === 'bilingual' || item.language === writingLanguage)
            && item.bundledAppliesTo.length > 0
            && relevantPurposes.some(purpose => purposeAcceptsSkillAppliesTo(item.bundledAppliesTo, purpose)),
          )
          setOutdatedCount(matched.length)
        })
        .catch(() => { if (!cancelled) setOutdatedCount(0) })
    }
    refresh()
    const unsubscribe = globalEventBus.on('REFRESH_RESOURCE', payload => {
      if (!sameProjectSessionContext(projectSession, payload.projectSession)) return
      if (payload.resources.includes('all') || payload.resources.includes('writingSkills')) {
        refresh()
      }
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [projectSession, variant, writingLanguage])

  const activeRecipeCount = useMemo(() => {
    const slots = variant === 'written' ? WRITTEN_RECIPE_SLOTS : DRAFT_RECIPE_SLOTS
    return slots.reduce((sum, [purpose, kind]) => sum + (bindings[purpose]?.[kind] ? 1 : 0), 0)
  }, [bindings, variant])

  const layer = useAnchoredLayer('start')
  const { open, layerId, anchorRef, triggerRef, layerRef, renderLayer, toggle } = layer

  useEffect(() => {
    if (open) layerRef.current?.focus()
  }, [open, layerRef])

  useEffect(() => {
    if (!open || !projectSession) return
    let cancelled = false
    const loadSkills = () => {
      void skillRegistry.loadAllShared()
        .then(() => { if (!cancelled) setSkills(skillRegistry.listAll()) })
        .catch(() => { if (!cancelled) setSkills([]) })
    }
    loadSkills()
    const unsubscribe = globalEventBus.on('REFRESH_RESOURCE', payload => {
      if (!sameProjectSessionContext(projectSession, payload.projectSession)) return
      if (payload.resources.includes('all') || payload.resources.includes('writingSkills')) {
        loadSkills()
      }
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [open, projectSession])

  const recipeWarnings = useMemo(
    () => (open ? evaluateChapterRecipeWarnings({ variant, bindings, skills, writingLanguage }) : []),
    [open, variant, bindings, skills, writingLanguage],
  )

  const title = text('当前写作配方', 'Writing skills for this book')

  return (
    <div className="pi-anchor" ref={anchorRef} data-chapter-skill-recipe>
      <Button
        ref={triggerRef}
        variant="text"
        size="sm"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? layerId : undefined}
        onClick={toggle}
      >
        <SlidersHorizontal size={14} aria-hidden />
        {activeRecipeCount > 0
          ? text(`写作配方 · ${activeRecipeCount}`, `Writing skills · ${activeRecipeCount}`)
          : text('写作配方', 'Writing skills')}
        {outdatedCount > 0 && (
          <span
            data-recipe-outdated-dot
            aria-label={text(`${outdatedCount} 份写作 Skill 有新版可更新`, `${outdatedCount} writing ${pluralEn(outdatedCount, 'skill')} can be updated`)}
            title={text(`有 ${outdatedCount} 份写作 Skill 为旧版，点开可一键更新`, `${outdatedCount} writing ${pluralEn(outdatedCount, 'skill')} outdated — open to update`)}
            className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--warn)]"
          />
        )}
      </Button>
      {open && renderLayer(
        <div
          id={layerId}
          ref={layerRef}
          role="dialog"
          aria-label={title}
          tabIndex={-1}
          className="pi-popover stage-ch-options stage-ch-skill-popover"
        >
          <p className="pi-popover-title">{title}</p>
          <div className="space-y-2.5">
            <div className="space-y-0.5">
              <div className="text-[0.72rem] font-medium text-[var(--color-text-secondary)]">
                {text('起草正文', 'Draft chapter')}
              </div>
              <FieldSkillPicker purpose="chapter-draft" kind="guidance" prefixLabel={text('方法', 'Method')} />
              <FieldSkillPicker purpose="chapter-draft" kind="style" prefixLabel={text('语体', 'Style')} />
            </div>
            {variant === 'written' && (
              <>
                <div className="space-y-0.5 border-t border-[var(--color-border)] pt-2">
                  <div className="text-[0.72rem] font-medium text-[var(--color-text-secondary)]">
                    {text('AI 审稿', 'Review chapter')}
                  </div>
                  <FieldSkillPicker purpose="review-chapter" kind="guidance" prefixLabel={text('方法', 'Method')} />
                </div>
                <div className="space-y-0.5 border-t border-[var(--color-border)] pt-2">
                  <div className="text-[0.72rem] font-medium text-[var(--color-text-secondary)]">
                    {text('按审稿意见修稿 / 直接修稿', 'Revise draft')}
                  </div>
                  <FieldSkillPicker purpose="refine-from-review" kind="guidance" prefixLabel={text('按审稿', 'From review')} />
                  <FieldSkillPicker purpose="refine-draft" kind="guidance" prefixLabel={text('直接修稿', 'Direct')} />
                  <FieldSkillPicker purpose="refine-draft" kind="style" prefixLabel={text('直接修稿语体', 'Direct revision style')} />
                  <p className="text-[0.68rem] leading-4 text-[var(--ink-3)]" data-refine-style-note>
                    {text(
                      '「按审稿意见修稿」默认保留原文文风与节奏，不套用直接修稿语体。',
                      '“Revise from review” preserves the manuscript’s voice and pacing by default and does not apply the direct revision style.',
                    )}
                  </p>
                </div>
              </>
            )}
          </div>
          {recipeWarnings.length > 0 && (
            <div
              role="status"
              data-recipe-warnings
              className="mt-2.5 space-y-1 rounded border border-[var(--rule)] bg-[var(--warn-soft)] px-2.5 py-2 text-[0.7rem] leading-4 text-[var(--ink-2)]"
            >
              <div className="font-medium text-[var(--warn)]">
                {text('配方冲突提醒', 'Recipe advisory')}
              </div>
              {recipeWarnings.map(item => (
                <p key={item.id} className="m-0">{text(item.zh, item.en)}</p>
              ))}
            </div>
          )}
          <p className="stage-ch-options-foot">
            {text('修改会同步保存到本书配置，下次起草/审稿/修稿即生效。', 'Saved to this book immediately; applies on the next draft, review, or revision.')}
          </p>
        </div>,
      )}
    </div>
  )
}
