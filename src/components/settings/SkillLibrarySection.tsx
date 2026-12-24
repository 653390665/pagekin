import { AlertTriangle, ArrowUpRight, ChevronDown, Download, ShieldCheck, Trash2 } from 'lucide-react'
import type { LoadedSkill } from '../../services/agent/skill-registry'
import {
  isAgentOnlyWritingSkill,
  isWritingSkillPurpose,
  purposeAcceptsSkillAppliesTo,
  WRITING_SKILL_PURPOSES,
  type LocalWritingSkillInspection,
  type RemoteWritingSkillInspection,
  type WritingSkillKind,
  type WritingSkillPurpose,
} from '../../shared/writing-skills'
import type { WritingLanguage } from '../../shared/writing-language'
import { useLocaleStore } from '../../stores/locale-store'
import { Button } from '../ui/Button'
import {
  FORMAT_COPY,
  LOCAL_SOURCE_COPY,
  REASON_COPY,
  SOURCE_COPY,
  formatBytes,
  localizedSkillDescription,
  localizedSkillLabel,
  purposeCopy,
  skillLabel,
  stageCopy,
} from './skill-settings-helpers'

export type SkillCandidate =
  | { origin: 'github'; inspection: RemoteWritingSkillInspection }
  | { origin: 'local'; inspection: LocalWritingSkillInspection }

export function CandidateCard({ candidate, busy, onInstall }: {
  candidate: SkillCandidate
  busy: boolean
  onInstall: () => void
}) {
  const text = useLocaleStore(state => state.text)
  const { inspection } = candidate
  const local = candidate.origin === 'local' ? candidate.inspection : null
  const sourceLabel = local
    ? text(`${LOCAL_SOURCE_COPY[local.sourceKind][0]} ${local.sourceName}`, `${LOCAL_SOURCE_COPY[local.sourceKind][1]} ${local.sourceName}`)
    : 'GitHub'
  return (
    <div role="group" aria-label={text('待安装的 Skill', 'Skill to install')} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)] px-4 py-3">
      <div className="flex items-start gap-3">
        {inspection.compatible
          ? <ShieldCheck size={17} aria-hidden className="mt-0.5 shrink-0 text-[var(--color-success-text)]" />
          : <AlertTriangle size={17} aria-hidden className="mt-0.5 shrink-0 text-[var(--color-warning-text)]" />}
        <div className="min-w-0 flex-1">
          <div className="break-words text-sm font-medium text-[var(--color-text)]">{inspection.metadata.name}</div>
          <p className="mt-0.5 break-words text-xs leading-5 text-[var(--color-text-muted)]">{inspection.metadata.description}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-text-secondary)]">
            <span>{text('来源：', 'Source: ')}{sourceLabel}</span>
            <span>{text('建议阶段：', 'Suggested stage: ')}{stageCopy(text, inspection.suggestedStage)}</span>
            <span>{text('语言：', 'Language: ')}{inspection.metadata.language}</span>
            <span>{formatBytes(inspection.utf8Bytes)}</span>
          </div>
          {local && local.bundledFiles.length > 0 && (
            <p className="mt-2 break-words text-xs text-[var(--color-text-secondary)]">
              {text(`将随 Skill 一起并入：${local.bundledFiles.join('、')}`, `Bundled with this skill: ${local.bundledFiles.join(', ')}`)}
            </p>
          )}
          {local && local.unbundledReferences.length > 0 && (
            <p className="mt-2 break-words text-xs text-[var(--color-text-secondary)]">
              {text(
                `SKILL.md 引用了这些文件，但它们不会随 Skill 安装，模型看不到：${local.unbundledReferences.join('、')}`,
                `SKILL.md links these files, but they are not installed so the model cannot see them: ${local.unbundledReferences.join(', ')}`,
              )}
            </p>
          )}
          {local && local.skippedFiles.length > 0 && (
            <p className="mt-2 break-words text-xs text-[var(--color-text-muted)]">
              {text(`已跳过不安装的文件：${local.skippedFiles.join('、')}`, `Skipped files (not installed): ${local.skippedFiles.join(', ')}`)}
            </p>
          )}
          {!inspection.compatible && (
            <p className="mt-2 text-xs text-[var(--color-warning-text)]">
              {text(
                `不兼容：${inspection.reasons.map(reason => text(REASON_COPY[reason]?.[0] ?? reason, REASON_COPY[reason]?.[1] ?? reason)).join('；')}`,
                `Incompatible: ${inspection.reasons.map(reason => text(REASON_COPY[reason]?.[0] ?? reason, REASON_COPY[reason]?.[1] ?? reason)).join('; ')}`,
              )}
            </p>
          )}
        </div>
        <Button onClick={onInstall} disabled={busy || !inspection.compatible}>
          <Download size={13} aria-hidden />
          {text('确认安装', 'Confirm install')}
        </Button>
      </div>
    </div>
  )
}

interface SkillLibraryCardProps {
  skill: LoadedSkill
  skills: readonly LoadedSkill[]
  bindings: Record<string, Partial<Record<WritingSkillKind, string>>>
  outdatedSkillIds?: ReadonlySet<string>
  writingLanguage: WritingLanguage
  hasProject: boolean
  busy: boolean
  onUninstall: (skill: LoadedSkill) => void
  onLocateBinding: (purpose: WritingSkillPurpose | null) => void
}

function resolvePrimaryJumpPurpose(
  skill: LoadedSkill,
  boundPurposes: readonly WritingSkillPurpose[],
): WritingSkillPurpose | null {
  if (boundPurposes.length > 0) return boundPurposes[0]
  if (skill.writingSkill.metadata.kind === 'style') return 'chapter-draft'
  const appliesTo = skill.writingSkill.metadata.appliesTo
  if (!appliesTo?.length) return null
  for (const entry of appliesTo) {
    if (isWritingSkillPurpose(entry)) return entry
  }
  return WRITING_SKILL_PURPOSES.find(purpose => purposeAcceptsSkillAppliesTo(appliesTo, purpose)) ?? null
}

function SkillLibraryCard({
  skill,
  skills,
  bindings,
  outdatedSkillIds,
  writingLanguage,
  hasProject,
  busy,
  onUninstall,
  onLocateBinding,
}: SkillLibraryCardProps) {
  const text = useLocaleStore(state => state.text)
  const lang = skill.writingSkill.metadata.language
  const fitsLanguage = lang === 'bilingual' || lang === writingLanguage
  const agentOnly = isAgentOnlyWritingSkill(skill.writingSkill)
  const isOutdatedBundled = skill.source === 'user' && Boolean(outdatedSkillIds?.has(skill.metadata.name))
  const boundPurposes = WRITING_SKILL_PURPOSES.filter(purpose =>
    bindings[purpose]?.guidance === skill.skillId || bindings[purpose]?.style === skill.skillId)
  const canLocateBinding = hasProject
    && !agentOnly
    && (boundPurposes.length > 0 || (skill.writingSkill.compatible && fitsLanguage && !skill.writingSkill.metadata.retired))
  const jumpPurpose = canLocateBinding ? resolvePrimaryJumpPurpose(skill, boundPurposes) : null
  const boundPurposeNames = boundPurposes.map(purpose => purposeCopy(text, purpose))
  const damaged = skill.writingSkill.reasons.includes('bundle-damaged')
  const supersededBy = skill.writingSkill.metadata.supersededBy
  const advisory = skill.writingSkill.metadata.bindRecommendation === 'advisory'
  let statusLabel = text('兼容', 'Compatible')
  if (!skill.writingSkill.compatible) statusLabel = damaged ? text('已损坏', 'Damaged') : text('不兼容', 'Incompatible')
  else if (!fitsLanguage) statusLabel = text('语言不匹配', 'Language mismatch')

  const notice = !skill.writingSkill.compatible
    ? (damaged
      ? text(REASON_COPY['bundle-damaged'][0], REASON_COPY['bundle-damaged'][1])
      : text(
        `不能绑：${skill.writingSkill.reasons.map(reason => text(REASON_COPY[reason]?.[0] ?? reason, REASON_COPY[reason]?.[1] ?? reason)).join('；')}`,
        `Cannot bind: ${skill.writingSkill.reasons.map(reason => text(REASON_COPY[reason]?.[0] ?? reason, REASON_COPY[reason]?.[1] ?? reason)).join('; ')}`,
      ))
    : !fitsLanguage
      ? text(
        `写作语言是 ${lang}，本书是 ${writingLanguage}。绑上会在生成时被拒，所以不列在下拉里。`,
        `Writes in ${lang} but the book is ${writingLanguage}. Binding it would be rejected at generation time, so it is not offered.`,
      )
      : supersededBy?.length
        ? (skill.writingSkill.metadata.supersededKind === 'newer-version'
          ? text(
            `已有更新版本，建议改绑：${supersededBy.map(id => skills.find(entry => entry.skillId === id)?.metadata.displayName ?? id).join('、')}`,
            `A newer version exists; bind instead: ${supersededBy.map(id => skills.find(entry => entry.skillId === id)?.metadata.displayName ?? id).join(', ')}`,
          )
          : text(
            `这是拆分前的父本，正文含两条分支并在一起。请改绑具体分支：${supersededBy.join('、')}`,
            `This is the pre-split parent; its body still contains both branches. Bind one of: ${supersededBy.join(', ')}`,
          ))
        : skill.writingSkill.metadata.retired
          ? text(
            `这份不列入任何步骤：${skill.writingSkill.metadata.retiredReason ?? '产物形状与所有注入点都不匹配'}。`
              + `它是「找灵感时手动用一次」的工具，绑到流水线上会把那一步的任务要求带偏。`,
            `This skill is not offered at any step: ${skill.writingSkill.metadata.retiredReason ?? 'its output shape matches no injection point'}. `
              + `It is a one-off brainstorming tool; binding it in the pipeline would pull that step off its own task.`,
          )
          : advisory
            ? (skill.writingSkill.metadata.advisoryReason === 'shape-conflict'
              ? (() => {
                const field = skill.writingSkill.metadata.dossierField
                const where = field === 'supportingCharacters'
                  ? text('「设定 → 配角与人设补充」', 'Settings → Supporting cast')
                  : text('「设定 → 主角人设」', 'Settings → Protagonist')
                return text(
                  `这份提示词产出十几栏的角色档案，而这一步只收 7 个固定字段（每字段约 120 字）。`
                    + `在「架构」页绑定它跑一次，把生成的完整档案粘贴进${where}`
                    + `（自由文本、无长度上限，写稿时作为作者事实注入）；角色记录里只放压缩后的 7 项。`,
                  `This skill produces a dossier of a dozen-plus sections, but this step accepts 7 fixed fields (~120 chars each). `
                    + `Bind it on the Architecture page, run once, then paste the full dossier into ${where} `
                    + `(free text, no length limit, injected as author facts when drafting); keep only the compressed 7 here.`,
                )
              })()
              : text(
                '产出的是分析报告，不是写作方法。只适合临时绑 → 跑一次 → 解绑，报告存进知识库。',
                'Produces an analysis report, not writing guidance. Use it as a one-off: bind, run once, unbind, and keep the report in the knowledge base.',
              ))
            : skill.writingSkill.metadata.slotMutex?.length
              ? text(
                `同一格互斥：与「${skill.writingSkill.metadata.slotMutex.join('」「')}」要求相反，一格只能绑一个。`,
                `Same slot, opposite requirements: cannot be used together with “${skill.writingSkill.metadata.slotMutex.join('”, “')}”.`,
              )
              : null

  return (
    <div
      data-skill-card={skill.skillId}
      className="flex items-start gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)] px-4 py-3"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-words text-sm font-medium text-[var(--color-text)]">{localizedSkillLabel(skill, text)}</span>
          <span className="rounded bg-[var(--color-hover)] px-1.5 py-0.5 text-[0.68rem] text-[var(--color-text-secondary)]">
            {text(SOURCE_COPY[skill.source][0], SOURCE_COPY[skill.source][1])}
          </span>
          <span className={`text-[0.68rem] ${skill.writingSkill.compatible && fitsLanguage ? 'text-[var(--color-success-text)]' : 'text-[var(--color-warning-text)]'}`}>
            {statusLabel}
          </span>
          {isOutdatedBundled && (
            <span
              data-skill-outdated-badge
              className="rounded-full bg-[var(--warn-soft)] px-2 py-0.5 text-[0.68rem] font-medium text-[var(--warn)]"
            >
              {text('有新版可更新', 'Update available')}
            </span>
          )}
          {hasProject && (
            boundPurposes.length > 0 ? (
              <span
                data-skill-active-badge="bound"
                title={boundPurposeNames.join(text('、', ', '))}
                className="rounded-full bg-[var(--ok-soft)] px-2 py-0.5 text-[0.68rem] font-medium text-[var(--color-success-text)]"
              >
                {boundPurposes.length === 1
                  ? text(`本书已启用 · ${boundPurposeNames[0]}`, `Active in book · ${boundPurposeNames[0]}`)
                  : text(
                    `本书已启用 · ${boundPurposes.length} 处（${boundPurposeNames.join('、')}）`,
                    `Active in book · ${boundPurposes.length} slots (${boundPurposeNames.join(', ')})`,
                  )}
              </span>
            ) : agentOnly ? (
              <span
                data-skill-active-badge="agent-only"
                className="rounded-full bg-[var(--color-hover)] px-2 py-0.5 text-[0.68rem] text-[var(--color-text-muted)]"
              >
                {text('仅书童 / 命令可用', 'Assistant / command only')}
              </span>
            ) : (
              <span
                data-skill-active-badge="inactive"
                className="rounded-full bg-[var(--color-hover)] px-2 py-0.5 text-[0.68rem] text-[var(--color-text-muted)]"
              >
                {text('当前作品未启用', 'Not active in this book')}
              </span>
            )
          )}
          {canLocateBinding && (
            <button
              type="button"
              data-skill-locate-binding
              disabled={busy}
              onClick={() => onLocateBinding(jumpPurpose)}
              className="inline-flex items-center gap-0.5 text-[0.7rem] font-medium text-[var(--accent)] underline-offset-2 hover:underline disabled:opacity-50"
            >
              <span>{boundPurposes.length > 0 ? text('定位绑定', 'Locate binding') : text('去绑定', 'Go to bind')}</span>
              <ArrowUpRight size={11} aria-hidden />
            </button>
          )}
        </div>
        {(skill.writingSkill.metadata.skillNote
          ?? skill.writingSkill.metadata.usageNote
          ?? skill.writingSkill.metadata.usage
          ?? (skill.source === 'builtin' ? localizedSkillDescription(skill, text) : null)) && (
          <p className="mt-1 text-xs leading-5 text-[var(--color-text-muted)]">
            {skill.writingSkill.metadata.skillNote
              ?? skill.writingSkill.metadata.usageNote
              ?? skill.writingSkill.metadata.usage
              ?? localizedSkillDescription(skill, text)}
          </p>
        )}
        {notice && (
          <p className="mt-1.5 break-words text-xs leading-5 text-[var(--color-warning-text)]">
            {notice}
          </p>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.7rem]">
          {skill.writingSkill.metadata.step ? (
            <span className="rounded bg-[var(--color-hover)] px-1.5 py-0.5 font-medium text-[var(--color-text)]">
              {text(`第 ${skill.writingSkill.metadata.step} 步`, `Step ${skill.writingSkill.metadata.step}`)}
            </span>
          ) : null}
          <span className="text-[var(--color-text)]">
            {skill.writingSkill.metadata.lineLabel && skill.writingSkill.metadata.line !== '(散件)'
              ? skill.writingSkill.metadata.lineLabel
              : skill.writingSkill.metadata.author || text('散件', 'Loose')}
          </span>
          {skill.writingSkill.metadata.format && (
            <span className="rounded bg-[var(--color-hover)] px-1.5 py-0.5 text-[var(--color-text-secondary)]">
              {text(
                FORMAT_COPY[skill.writingSkill.metadata.format]?.[0] ?? skill.writingSkill.metadata.format,
                FORMAT_COPY[skill.writingSkill.metadata.format]?.[1] ?? skill.writingSkill.metadata.format,
              )}
            </span>
          )}
          <span className="text-[var(--color-text-muted)]">
            {`${formatBytes(skill.writingSkill.utf8Bytes)} · ${skill.writingSkill.metadata.language}`}
          </span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.7rem] text-[var(--color-text-muted)]">
          {skill.writingSkill.metadata.kind === 'style' ? (
            <span>
              {text(
                '只用于「起草正文」的风格槽，和其他风格档二选一',
                'Style slot of Chapter drafting only; pick one',
              )}
            </span>
          ) : skill.writingSkill.metadata.appliesTo?.length ? (
            <span>
              {text('只在', 'Only at')}{' '}
              {skill.writingSkill.metadata.appliesTo
                .map(entry => isWritingSkillPurpose(entry) ? purposeCopy(text, entry) : entry)
                .join(text('、', ', '))}
            </span>
          ) : (
            <span>{text('所属阶段的所有步骤都能用', 'Applies to every step in its stage')}</span>
          )}
        </div>
      </div>
      {skill.source === 'user' && (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => onUninstall(skill)}
          disabled={busy}
          aria-label={text(`卸载 ${skillLabel(skill)}`, `Uninstall ${skillLabel(skill)}`)}
        >
          <Trash2 size={14} />
        </Button>
      )}
    </div>
  )
}

interface SkillLibrarySectionProps {
  skills: readonly LoadedSkill[]
  allSkills: readonly LoadedSkill[]
  libraryGroups: ReadonlyArray<{ label: string; skills: LoadedSkill[] }>
  bindings: Record<string, Partial<Record<WritingSkillKind, string>>>
  outdatedSkillIds?: ReadonlySet<string>
  writingLanguage: WritingLanguage
  hasProject: boolean
  skillQuery: string
  matchedCount: number
  archivedCount: number
  showArchived: boolean
  collapsedGroups: readonly string[]
  allExpanded: boolean
  busy: boolean
  onToggleArchived: () => void
  onToggleExpandAll: () => void
  onToggleGroup: (label: string) => void
  onUninstall: (skill: LoadedSkill) => void
  onLocateBinding: (purpose: WritingSkillPurpose | null) => void
}

export function SkillLibrarySection({
  skills,
  allSkills,
  libraryGroups,
  bindings,
  outdatedSkillIds,
  writingLanguage,
  hasProject,
  skillQuery,
  matchedCount,
  archivedCount,
  showArchived,
  collapsedGroups,
  allExpanded,
  busy,
  onToggleArchived,
  onToggleExpandAll,
  onToggleGroup,
  onUninstall,
  onLocateBinding,
}: SkillLibrarySectionProps) {
  const text = useLocaleStore(state => state.text)
  return (
    <section className="space-y-2" aria-labelledby="writing-skill-library-title">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 id="writing-skill-library-title" className="text-sm font-semibold text-[var(--color-text)]">
          {text('Skill 库', 'Skill library')}
        </h3>
        <span className="text-xs text-[var(--color-text-muted)]">
          {skillQuery.trim()
            ? text(`${matchedCount} 份匹配`, `${matchedCount} matching`)
            : text(`${skills.length} 份，按产品线分组`, `${skills.length} skills, grouped by product line`)}
        </span>
        <span className="flex-1" />
        {archivedCount > 0 && (
          <Button variant="ghost" size="sm" onClick={onToggleArchived}>
            {showArchived
              ? text('隐藏已归档', 'Hide archived')
              : text(`显示已归档 (${archivedCount})`, `Show archived (${archivedCount})`)}
          </Button>
        )}
        {skills.length > 0 && (
          <Button variant="ghost" size="sm" onClick={onToggleExpandAll}>
            {allExpanded ? text('全部收起', 'Collapse all') : text('全部展开', 'Expand all')}
          </Button>
        )}
      </div>
      {skills.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--color-border)] py-8 text-center text-xs text-[var(--color-text-muted)]">
          {text('暂无可用 Skill', 'No skills available')}
        </div>
      ) : libraryGroups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--color-border)] py-8 text-center text-xs text-[var(--color-text-muted)]">
          {text('没有符合筛选条件的 Skill。', 'No skills match the filter.')}
        </div>
      ) : libraryGroups.map(group => {
        const collapsed = !skillQuery.trim() && collapsedGroups.includes(group.label)
        const activeInGroup = group.skills.some(skill =>
          WRITING_SKILL_PURPOSES.some(purpose =>
            bindings[purpose]?.guidance === skill.skillId || bindings[purpose]?.style === skill.skillId))
        return (
          <div key={group.label} className="space-y-2">
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--color-hover)]"
              aria-expanded={!collapsed}
              onClick={() => onToggleGroup(group.label)}
            >
              <ChevronDown
                size={13}
                aria-hidden
                className={collapsed ? '-rotate-90 text-[var(--color-text-muted)]' : ''}
              />
              <span className="text-xs font-semibold text-[var(--color-text)]">{group.label}</span>
              <span className="text-[0.7rem] text-[var(--color-text-muted)]">{group.skills.length}</span>
              {activeInGroup && (
                <span className="rounded-full bg-[var(--color-hover)] px-1.5 py-0.5 text-[0.62rem] text-[var(--color-success-text)]">
                  {text('已启用', 'In use')}
                </span>
              )}
            </button>
            {!collapsed && (
              <div className="space-y-2">
                {group.skills.map(skill => (
                  <SkillLibraryCard
                    key={skill.skillId}
                    skill={skill}
                    skills={allSkills}
                    bindings={bindings}
                    outdatedSkillIds={outdatedSkillIds}
                    writingLanguage={writingLanguage}
                    hasProject={hasProject}
                    busy={busy}
                    onUninstall={onUninstall}
                    onLocateBinding={onLocateBinding}
                  />
                ))}
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}
