import { ArrowUpRight, Layers, Trash2, X } from 'lucide-react'
import {
  WRITING_SKILL_PURPOSES,
  type WritingSkillKind,
  type WritingSkillPurpose,
} from '../../shared/writing-skills'
import type { LoadedSkill } from '../../services/agent/skill-registry'
import type { WritingSkillBindingFileV3 } from '../../services/agent/writing-skill-bindings'
import { useLocaleStore } from '../../stores/locale-store'
import { Button } from '../ui/Button'
import { KIND_COPY, localizedSkillLabel, purposeCopy } from './skill-settings-helpers'

const CHAIN_ORDER: readonly WritingSkillPurpose[] = [
  'generate-field-core-outline',
  'generate-field-world-setting',
  'generate-field-golden-finger',
  'generate-field-protagonist-profile',
  'generate-field-supporting-characters',
  'generate-field-writing-style',
  'generate-field-global-guidance',
  'generate-field',
  'generate-global-config',
  'generate-global-config-replacement',
  'generate-global-guidance-replacement',
  'generate-core-seed',
  'generate-world-building',
  'character-architecture-manifest',
  'character-architecture-details',
  'plot-outline:chapter',
  'generate-plot-architecture',
  'chapter-blueprint-directory',
  'chapter-draft',
  'review-chapter',
  'refine-draft',
  'refine-from-review',
  'planning-material-character-extraction',
  'import-inference',
  'import-chapter-blueprints',
]

const ORPHANED_OVERVIEW_PURPOSES: ReadonlySet<WritingSkillPurpose> = new Set<WritingSkillPurpose>([
  'generate-field-protagonist-profile',
  'generate-field-supporting-characters',
  'generate-field',
  'generate-global-config',
  'generate-global-config-replacement',
  'generate-global-guidance-replacement',
  'character-architecture-manifest',
])

interface BookActiveSkillsOverviewProps {
  projectName: string
  bindings: WritingSkillBindingFileV3['bindings']
  skills: readonly LoadedSkill[]
  busy: boolean
  onClearAll: () => void
  onUnbindSlot?: (purpose: WritingSkillPurpose, kind: WritingSkillKind) => void
  onLocateSlot?: (purpose: WritingSkillPurpose) => void
}

/**
 * 当前作品的只读 Skill 生效总览卡（不放下拉编辑器，严格遵守绑定入口唯一性契约）。
 */
export function BookActiveSkillsOverview({
  projectName,
  bindings,
  skills,
  busy,
  onClearAll,
  onUnbindSlot,
  onLocateSlot,
}: BookActiveSkillsOverviewProps) {
  const text = useLocaleStore(state => state.text)
  const skillById = new Map(skills.map(skill => [skill.skillId, skill]))

  const entries: Array<{
    key: string
    purpose: WritingSkillPurpose
    kind: WritingSkillKind
    purposeLabel: string
    kindLabel: string
    skillName: string
    missing: boolean
    removable: boolean
  }> = []

  const orderedPurposes = [
    ...CHAIN_ORDER,
    ...WRITING_SKILL_PURPOSES.filter(purpose => !CHAIN_ORDER.includes(purpose)),
  ]
  for (const purpose of orderedPurposes) {
    const slot = bindings[purpose]
    if (!slot) continue
    for (const kind of ['guidance', 'style'] as const satisfies readonly WritingSkillKind[]) {
      const skillId = slot[kind]
      if (!skillId) continue
      const loaded = skillById.get(skillId)
      const missing = !loaded
      entries.push({
        key: `${purpose}:${kind}`,
        purpose,
        kind,
        purposeLabel: purposeCopy(text, purpose),
        kindLabel: text(...KIND_COPY[kind]),
        skillName: loaded ? localizedSkillLabel(loaded, text) : skillId,
        missing,
        removable: missing || ORPHANED_OVERVIEW_PURPOSES.has(purpose),
      })
    }
  }

  const boundPurposes = orderedPurposes.filter(purpose => Boolean(bindings[purpose]?.guidance || bindings[purpose]?.style)).length
  const defaultPurposes = Math.max(0, orderedPurposes.length - boundPurposes)

  return (
    <div
      className="space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)] p-4"
      data-book-skills-overview
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Layers size={14} aria-hidden className="text-[var(--color-text-secondary)]" />
          <span className="text-xs font-semibold text-[var(--color-text)]">
            {text(`《${projectName}》已生效 Skill 总览`, `Active skills for “${projectName}”`)}
          </span>
          <span className="rounded-full bg-[var(--color-hover)] px-2 py-0.5 text-[0.68rem] text-[var(--color-text-secondary)]">
            {text(`${entries.length} 项已绑定`, `${entries.length} bound`)}
          </span>
        </div>
        {entries.length > 0 && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClearAll}>
            <Trash2 size={12} aria-hidden />
            {text('清空本书绑定', 'Clear book bindings')}
          </Button>
        )}
      </div>

      {entries.length === 0 ? (
        <p className="text-[0.72rem] leading-5 text-[var(--color-text-muted)]">
          {text(
            '当前作品尚未绑定写作 Skill，可从下方预设包一键套用，或在设定/架构页字段旁单独选择。',
            'No writing skills are bound to this book yet. Apply a preset pack below or pick one next to a field.',
          )}
        </p>
      ) : (
        <>
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {entries.map(entry => (
              <li
                key={entry.key}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-[0.7rem]"
              >
                <span className="min-w-0 truncate text-[var(--color-text-secondary)]">
                  {entry.purposeLabel}
                  <span className="ml-1 text-[var(--color-text-muted)]">· {entry.kindLabel}</span>
                </span>
                <div className="flex max-w-[60%] items-center gap-1">
                  <span
                    className={`truncate font-medium ${entry.missing ? 'text-[var(--color-warning-text)]' : 'text-[var(--color-text)]'}`}
                    title={entry.skillName}
                  >
                    {entry.skillName}
                  </span>
                  {onLocateSlot && !entry.missing && !entry.removable && (
                    <button
                      type="button"
                      disabled={busy}
                      data-overview-locate={entry.purpose}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[0.65rem] font-medium text-[var(--accent)] hover:bg-[var(--color-hover)] disabled:opacity-50"
                      aria-label={text(`定位「${entry.purposeLabel}」绑定`, `Locate ${entry.purposeLabel} binding`)}
                      title={text('定位绑定位置', 'Locate binding')}
                      onClick={() => onLocateSlot(entry.purpose)}
                    >
                      <span>{text('定位', 'Locate')}</span>
                      <ArrowUpRight size={10} aria-hidden />
                    </button>
                  )}
                  {onUnbindSlot && entry.removable && (
                    <button
                      type="button"
                      disabled={busy}
                      className="inline-flex shrink-0 items-center rounded p-0.5 text-[var(--color-text-muted)] hover:bg-[var(--color-hover)] hover:text-[var(--color-text)]"
                      aria-label={text(`移除「${entry.purposeLabel}」绑定`, `Remove ${entry.purposeLabel} binding`)}
                      title={text('移除失效或旧版绑定', 'Remove missing or legacy binding')}
                      onClick={() => onUnbindSlot(entry.purpose, entry.kind)}
                    >
                      <X size={11} aria-hidden />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <p className="text-[0.68rem] text-[var(--color-text-muted)]">
            {text(
              `其余 ${defaultPurposes} 个环节未单独绑定，将使用系统默认写作要求。`,
              `${defaultPurposes} other step(s) use the default system behavior.`,
            )}
          </p>
        </>
      )}
    </div>
  )
}
