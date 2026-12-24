import { Download, PackagePlus, Trash2 } from 'lucide-react'
import type { WritingSkillPresetPackSummary } from '../../shared/ipc-channels'
import type { PresetPackApplyMode, PresetPackInspection } from '../../services/agent/writing-skill-bindings'
import { useLocaleStore } from '../../stores/locale-store'
import { Button } from '../ui/Button'

interface SkillPresetPacksSectionProps {
  packs: readonly WritingSkillPresetPackSummary[]
  busy: boolean
  hasProject?: boolean
  projectName?: string
  packStatuses?: Readonly<Record<string, PresetPackInspection>>
  boundSlotTotal?: number
  onInstallPack: (pack: WritingSkillPresetPackSummary) => void
  onApplyPack?: (pack: WritingSkillPresetPackSummary, mode: PresetPackApplyMode) => void
  onClearAllBindings?: () => void
}

export function SkillPresetPacksSection({
  packs,
  busy,
  hasProject = false,
  projectName,
  packStatuses,
  boundSlotTotal = 0,
  onInstallPack,
  onApplyPack,
  onClearAllBindings,
}: SkillPresetPacksSectionProps) {
  const text = useLocaleStore(state => state.text)
  if (packs.length === 0) return null

  const formatBookStatus = (status: PresetPackInspection) => {
    const bookLabel = projectName ? `《${projectName}》` : text('本书', 'this book')
    if (status.totalSlots === 0) {
      return text('此包仅含通用语体/规则（需到具体槽位手动选用）', 'Contains general prose styles only (pick per slot)')
    }
    if (status.matchedSlots === status.totalSlots) {
      return text(
        `已套用于${bookLabel} · ${status.matchedSlots}/${status.totalSlots} 槽位生效`,
        `Applied to ${projectName ? `“${projectName}”` : 'this book'} · ${status.matchedSlots}/${status.totalSlots} active`,
      )
    }
    if (status.matchedSlots > 0 && status.conflictingSlots > 0) {
      return text(
        `部分生效 ${status.matchedSlots}/${status.totalSlots} · ${status.conflictingSlots} 项被其他 Skill 占用`,
        `Partially active ${status.matchedSlots}/${status.totalSlots} · ${status.conflictingSlots} occupied`,
      )
    }
    if (status.matchedSlots > 0) {
      return text(
        `部分生效 ${status.matchedSlots}/${status.totalSlots} 槽位`,
        `Partially active ${status.matchedSlots}/${status.totalSlots}`,
      )
    }
    if (status.conflictingSlots > 0) {
      return text(
        `${status.conflictingSlots}/${status.totalSlots} 槽位已有其他绑定`,
        `${status.conflictingSlots}/${status.totalSlots} slots bound elsewhere`,
      )
    }
    return text(
      `可自动套用 ${status.totalSlots} 个步骤槽位（尚未套用）`,
      `Ready to bind ${status.totalSlots} step slot(s)`,
    )
  }

  return (
    <div className="space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--color-text)]">
          <PackagePlus size={14} aria-hidden className="text-[var(--color-text-secondary)]" />
          {text('一键装入预设创作包', 'Preset skill packs')}
          {hasProject && projectName && (
            <span className="rounded-full bg-[var(--color-hover)] px-2 py-0.5 text-[0.68rem] font-normal text-[var(--color-text-secondary)]">
              {text(`当前作品：《${projectName}》`, `Current book: “${projectName}”`)}
            </span>
          )}
        </div>
        {hasProject && boundSlotTotal > 0 && onClearAllBindings && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClearAllBindings}>
            <Trash2 size={12} aria-hidden />
            {text('清空本书绑定', 'Clear book bindings')}
          </Button>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {packs.map(pack => {
          const outdatedCount = pack.outdatedCount ?? 0
          const allInstalled = pack.installedCount >= pack.totalCount
          const upToDate = allInstalled && outdatedCount === 0
          const status = hasProject && pack.installedCount > 0 ? packStatuses?.[pack.id] : undefined
          const hasConflicts = Boolean(status && status.conflictingSlots > 0)
          const fullyMatched = Boolean(status && status.totalSlots > 0 && status.matchedSlots === status.totalSlots)
          return (
            <div
              key={pack.id}
              data-preset-pack={pack.id}
              className="flex flex-col justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2.5"
            >
              <div className="space-y-1">
                <div className="text-xs font-medium text-[var(--color-text)]">
                  {text(pack.title.zhCN, pack.title.enUS)}
                </div>
                <p className="text-[0.68rem] leading-4 text-[var(--color-text-muted)]">
                  {text(pack.description.zhCN, pack.description.enUS)}
                </p>
                {status && (
                  <p className="text-[0.68rem] leading-4 text-[var(--color-accent)]" data-pack-book-status>
                    {formatBookStatus(status)}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[0.68rem] text-[var(--color-text-secondary)]">
                  {text(
                    `已安装 ${pack.installedCount} / ${pack.totalCount} 份`,
                    `${pack.installedCount} / ${pack.totalCount} installed`,
                  )}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {hasProject && onApplyPack && (
                    hasConflicts ? (
                      <>
                        {status && status.emptySlots > 0 && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() => onApplyPack(pack, 'fill-empty')}
                          >
                            {text('仅补齐空位', 'Fill empty')}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => onApplyPack(pack, 'replace')}
                        >
                          {text('替换当前绑定', 'Replace bindings')}
                        </Button>
                      </>
                    ) : fullyMatched ? (
                      <Button variant="secondary" size="sm" disabled>
                        {text('已全套用', 'Applied')}
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy || pack.installedCount <= 0 || status?.totalSlots === 0}
                        onClick={() => onApplyPack(pack, 'fill-empty')}
                      >
                        {text('套用到当前作品', 'Apply to book')}
                      </Button>
                    )
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || upToDate}
                    className={!upToDate && allInstalled && outdatedCount > 0
                      ? 'border-[var(--accent)] font-medium text-[var(--accent)]'
                      : undefined}
                    onClick={() => onInstallPack(pack)}
                  >
                    <Download size={12} aria-hidden />
                    {upToDate
                      ? text('已全装', 'Installed')
                      : allInstalled && outdatedCount > 0
                        ? text(`更新预设包 (${outdatedCount})`, `Update pack (${outdatedCount})`)
                        : text('装入预设包', 'Install pack')}
                  </Button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
