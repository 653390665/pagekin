import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Replace, Search } from 'lucide-react'
import { displayedErrorMessage } from '../../i18n/app-errors'
import {
  replaceCrossChapterMatches,
  searchCrossChapterProject,
  type CrossChapterSearchHit,
  type CrossChapterSearchScope,
} from '../../services/cross-chapter-search'
import { chapterLabel } from '../../shared/chapter-label'
import { pluralEn } from '../../shared/plural-en'
import { projectSessionContextFromProject } from '../../shared/project-session-context'
import { currentInterfaceLocale, useLocaleStore } from '../../stores/locale-store'
import { navigate } from '../../stores/navigation/navigation-intents'
import { useProjectStore } from '../../stores/project-store'
import { Button } from '../ui/Button'
import { confirm as confirmAction } from '../ui/Confirm'
import { Input } from '../ui/Input'
import { SegmentedControl } from '../ui/SegmentedControl'
import { InkDialog } from './InkDialog'

interface CrossChapterSearchDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const FIELD_LABELS: Record<CrossChapterSearchHit['field'], readonly [string, string]> = {
  content: ['正文', 'Prose'],
  title: ['章名', 'Title'],
  purpose: ['章节目的', 'Purpose'],
  keyEvents: ['核心事件', 'Key events'],
  suspenseHook: ['章末悬念', 'Hook'],
}

export default function CrossChapterSearchDialog({ open, onOpenChange }: CrossChapterSearchDialogProps) {
  const text = useLocaleStore(s => s.text)
  const project = useProjectStore(s => s.currentProject)
  const projectId = project?.id
  const projectPath = project?.path
  const sessionLease = project?.sessionLease
  const projectSession = useMemo(
    () => (projectId && projectPath && sessionLease
      ? projectSessionContextFromProject({ id: projectId, path: projectPath, sessionLease })
      : null),
    [projectId, projectPath, sessionLease],
  )

  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [scope, setScope] = useState<CrossChapterSearchScope>('all')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [hits, setHits] = useState<CrossChapterSearchHit[]>([])
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [searching, setSearching] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [searchedOnce, setSearchedOnce] = useState(false)
  const mountedRef = useRef(true)
  const sessionRef = useRef(projectSession)
  const resetKey = `${open}:${projectId ?? ''}:${projectPath ?? ''}:${sessionLease ?? ''}`
  const [prevResetKey, setPrevResetKey] = useState(resetKey)
  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey)
    setHits([])
    setSelectedKeys(new Set())
    setStatusMessage(null)
    setSearchedOnce(false)
  }

  useEffect(() => {
    sessionRef.current = projectSession
  }, [projectSession])

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const editableHits = useMemo(() => hits.filter(hit => !hit.readOnly), [hits])
  const selectedEditableCount = useMemo(
    () => editableHits.filter(hit => selectedKeys.has(hit.key)).length,
    [editableHits, selectedKeys],
  )
  const selectedMatchTotal = useMemo(
    () => editableHits.filter(hit => selectedKeys.has(hit.key)).reduce((sum, hit) => sum + hit.matchCount, 0),
    [editableHits, selectedKeys],
  )

  const isSameActiveSession = (session: NonNullable<typeof projectSession>) =>
    mountedRef.current
    && sessionRef.current?.projectId === session.projectId
    && sessionRef.current?.leaseId === session.leaseId
    && sessionRef.current?.projectPath === session.projectPath

  const runSearch = async () => {
    if (!projectSession || !query.trim()) return
    const session = projectSession
    setSearching(true)
    setStatusMessage(null)
    try {
      const results = await searchCrossChapterProject({
        projectSession: session,
        query,
        scope,
        caseSensitive,
      })
      if (!isSameActiveSession(session)) return
      setHits(results)
      setSelectedKeys(new Set(results.filter(hit => !hit.readOnly).map(hit => hit.key)))
      setSearchedOnce(true)
    } catch (error) {
      if (isSameActiveSession(session)) setStatusMessage(displayedErrorMessage(currentInterfaceLocale(), error))
    } finally {
      if (mountedRef.current) setSearching(false)
    }
  }

  const toggleKey = (key: string) => {
    setSelectedKeys(previous => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleSelectAllEditable = () => {
    if (selectedEditableCount === editableHits.length) {
      setSelectedKeys(new Set())
    } else {
      setSelectedKeys(new Set(editableHits.map(hit => hit.key)))
    }
  }

  const runReplace = async () => {
    if (!projectSession || !query.trim() || selectedEditableCount === 0) return
    const session = projectSession
    const confirmed = await confirmAction(
      text(
        `确认把所选 ${selectedEditableCount} 项里的 ${selectedMatchTotal} 处“${query.trim()}”替换为“${replacement}”？已定稿章节保持只读不会被修改。`,
        `Replace ${selectedMatchTotal} ${pluralEn(selectedMatchTotal, 'occurrence')} across ${selectedEditableCount} selected ${pluralEn(selectedEditableCount, 'item')}? Finalized chapters remain read-only.`,
      ),
      { title: text('确认跨章批量替换', 'Confirm cross-chapter replace') },
    )
    if (!confirmed || !isSameActiveSession(session)) return
    setReplacing(true)
    setStatusMessage(null)
    try {
      const receipt = await replaceCrossChapterMatches({
        projectSession: session,
        hits,
        selectedKeys,
        query,
        replacement,
        caseSensitive,
      })
      if (!isSameActiveSession(session)) return
      const chapterSummary = receipt.replacedChapters.length
        ? text(`第 ${receipt.replacedChapters.join('、')} 章`, `chapters ${receipt.replacedChapters.join(', ')}`)
        : text('0 章', '0 chapters')
      const errorSuffix = receipt.errors.length > 0 ? ` (${receipt.errors.join('; ')})` : ''
      setStatusMessage(
        text(
          `已替换 ${receipt.totalReplacements} 处（${chapterSummary}）。${receipt.skippedReadOnly > 0 ? `跳过 ${receipt.skippedReadOnly} 处已定稿只读内容。` : ''}${errorSuffix}`,
          `Replaced ${receipt.totalReplacements} ${pluralEn(receipt.totalReplacements, 'match', 'matches')} (${chapterSummary}).${receipt.skippedReadOnly > 0 ? ` Skipped ${receipt.skippedReadOnly} finalized read-only ${pluralEn(receipt.skippedReadOnly, 'item')}.` : ''}${errorSuffix}`,
        ),
      )
      if (receipt.totalReplacements > 0) {
        const refreshed = await searchCrossChapterProject({
          projectSession: session,
          query,
          scope,
          caseSensitive,
        })
        if (!isSameActiveSession(session)) return
        setHits(refreshed)
        setSelectedKeys(new Set(refreshed.filter(hit => !hit.readOnly).map(hit => hit.key)))
      }
    } catch (error) {
      if (isSameActiveSession(session)) setStatusMessage(displayedErrorMessage(currentInterfaceLocale(), error))
    } finally {
      if (mountedRef.current) setReplacing(false)
    }
  }

  return (
    <InkDialog
      open={open}
      onOpenChange={nextOpen => {
        if (!nextOpen && replacing) return
        onOpenChange(nextOpen)
      }}
      title={text('跨章检索与替换', 'Cross-chapter search & replace')}
      description={text(
        '检索全书章节正文与蓝图字段。已定稿章节仅只读展示，不会误改。',
        'Search prose and blueprint fields across all chapters. Finalized chapters are read-only and never overwritten.',
      )}
      keepOnOutsideClick
      footer={(
        <>
          <Button variant="ghost" disabled={replacing} onClick={() => onOpenChange(false)}>
            {text('关闭', 'Close')}
          </Button>
          <Button
            variant="primary"
            disabled={replacing || searching || selectedEditableCount === 0 || !query.trim()}
            onClick={() => void runReplace()}
          >
            <Replace size={13} aria-hidden />
            {text(
              `替换所选 (${selectedMatchTotal})`,
              `Replace selected (${selectedMatchTotal})`,
            )}
          </Button>
        </>
      )}
    >
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="cross-search-query" className="text-xs font-medium text-[var(--color-text-secondary)]">
              {text('查找内容', 'Search for')}
            </label>
            <Input
              id="cross-search-query"
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void runSearch()
                }
              }}
              placeholder={text('输入人名、地名或关键词', 'Character name, place, or phrase')}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="cross-search-replace" className="text-xs font-medium text-[var(--color-text-secondary)]">
              {text('替换为', 'Replace with')}
            </label>
            <Input
              id="cross-search-replace"
              value={replacement}
              onChange={event => setReplacement(event.target.value)}
              placeholder={text('输入替换后的文本', 'Replacement text')}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label={text('检索范围', 'Search scope')}
            value={scope}
            onChange={setScope}
            options={[
              { value: 'all', label: text('全部', 'All') },
              { value: 'drafts', label: text('正文', 'Prose') },
              { value: 'blueprints', label: text('蓝图', 'Blueprints') },
            ]}
          />
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--color-text-secondary)]">
            <input
              type="checkbox"
              checked={caseSensitive}
              onChange={event => setCaseSensitive(event.target.checked)}
            />
            {text('区分大小写', 'Case sensitive')}
          </label>
          <span className="flex-1" />
          <Button
            variant="outline"
            size="sm"
            disabled={searching || !projectSession || !query.trim()}
            onClick={() => void runSearch()}
          >
            <Search size={13} aria-hidden />
            {searching ? text('检索中…', 'Searching…') : text('开始检索', 'Search')}
          </Button>
        </div>

        {statusMessage && (
          <p role="status" className="rounded-lg bg-[var(--color-hover)] px-3 py-2 text-xs text-[var(--color-text)]">
            {statusMessage}
          </p>
        )}

        {hits.length > 0 && (
          <div className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
            <span>
              {text(
                `共找到 ${hits.length} 项（可替换 ${editableHits.length} 项）`,
                `${hits.length} ${pluralEn(hits.length, 'item')} matched (${editableHits.length} editable)`,
              )}
            </span>
            {editableHits.length > 0 && (
              <button
                type="button"
                className="underline-offset-2 hover:underline"
                onClick={toggleSelectAllEditable}
              >
                {selectedEditableCount === editableHits.length
                  ? text('取消全选', 'Deselect all')
                  : text('全选可改项', 'Select all editable')}
              </button>
            )}
          </div>
        )}

        <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
          {searchedOnce && hits.length === 0 && (
            <div className="rounded-lg border border-dashed border-[var(--color-border)] py-6 text-center text-xs text-[var(--color-text-muted)]">
              {text('未找到匹配内容。', 'No matching text found.')}
            </div>
          )}
          {hits.map(hit => (
            <div
              key={hit.key}
              className="flex items-start gap-2.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 py-2 text-xs"
            >
              <input
                type="checkbox"
                className="mt-1 shrink-0"
                disabled={hit.readOnly}
                checked={!hit.readOnly && selectedKeys.has(hit.key)}
                onChange={() => toggleKey(hit.key)}
                aria-label={text(
                  `选择 ${chapterLabel(hit.chapterNumber, text)}`,
                  `Select ${chapterLabel(hit.chapterNumber, text)}`,
                )}
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-[var(--color-text)]">
                    {chapterLabel(hit.chapterNumber, text)}
                    {hit.chapterTitle ? ` · ${hit.chapterTitle}` : ''}
                  </span>
                  <span className="rounded bg-[var(--color-hover)] px-1.5 py-0.5 text-[0.68rem] text-[var(--color-text-secondary)]">
                    {text(...FIELD_LABELS[hit.field])}
                  </span>
                  {hit.readOnly && (
                    <span className="text-[0.68rem] text-[var(--color-warning-text)]">
                      {text('已定稿（只读）', 'Finalized (read-only)')}
                    </span>
                  )}
                  <span className="text-[0.68rem] text-[var(--color-text-muted)]">
                    {text(`${hit.matchCount} 处`, `${hit.matchCount} ${pluralEn(hit.matchCount, 'hit')}`)}
                  </span>
                </div>
                <p className="break-words text-[var(--color-text-muted)]">
                  <span>{hit.snippet.prefix}</span>
                  <mark className="rounded bg-[var(--color-hover)] px-0.5 font-semibold text-[var(--color-text)]">
                    {hit.snippet.match}
                  </mark>
                  <span>{hit.snippet.suffix}</span>
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onOpenChange(false)
                  navigate({ kind: 'chapter', chapterNumber: hit.chapterNumber })
                }}
              >
                {text('跳转', 'Jump')}
                <ArrowRight size={12} aria-hidden />
              </Button>
            </div>
          ))}
        </div>
      </div>
    </InkDialog>
  )
}
