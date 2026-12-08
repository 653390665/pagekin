import { countDraftUnits } from '../shared/draft-units'
import { DRAFT_STATUS_INFO } from '../shared/draft-status'
import { globalEventBus } from '../shared/event-bus'
import type { DatabaseChannels, ProjectSessionContext } from '../shared/ipc-channels'

type BlueprintData = DatabaseChannels['db:blueprint-get-all']['return'][number]
type DraftListAllRow = DatabaseChannels['db:draft-list-all']['return'][number]
import { formatResourceUri } from '../shared/project-paths'
import { sameProjectPathKey } from '../shared/project-session-context'
import { useEditorStore } from '../stores/editor-store'
import { clearCrashRecoveryEntry } from '../stores/crash-recovery-cache'
import { ipc } from './ipc-client'

export type CrossChapterSearchScope = 'all' | 'drafts' | 'blueprints'

export interface SearchSnippet {
  prefix: string
  match: string
  suffix: string
}

export interface CrossChapterSearchHit {
  key: string
  kind: 'draft' | 'blueprint'
  chapterNumber: number
  chapterTitle: string
  field: 'content' | 'title' | 'purpose' | 'keyEvents' | 'suspenseHook'
  draftId?: number
  readOnly: boolean
  matchCount: number
  snippet: SearchSnippet
  fullText: string
  blueprint?: BlueprintData
}

export interface CrossChapterReplaceResult {
  replacedItems: number
  replacedChapters: number[]
  totalReplacements: number
  skippedReadOnly: number
  errors: string[]
}

export function findLiteralMatchOffsets(
  source: string,
  query: string,
  caseSensitive = false,
): number[] {
  if (!query) return []
  const haystack = caseSensitive ? source : source.toLocaleLowerCase()
  const needle = caseSensitive ? query : query.toLocaleLowerCase()
  const offsets: number[] = []
  let index = 0
  while (index <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, index)
    if (found < 0) break
    offsets.push(found)
    index = found + Math.max(1, needle.length)
  }
  return offsets
}

export function replaceLiteralText(
  source: string,
  query: string,
  replacement: string,
  caseSensitive = false,
): { replacedText: string; count: number } {
  const offsets = findLiteralMatchOffsets(source, query, caseSensitive)
  if (offsets.length === 0) return { replacedText: source, count: 0 }
  let cursor = 0
  const chunks: string[] = []
  for (const start of offsets) {
    chunks.push(source.slice(cursor, start), replacement)
    cursor = start + query.length
  }
  chunks.push(source.slice(cursor))
  return { replacedText: chunks.join(''), count: offsets.length }
}

export function buildMatchSnippet(source: string, matchStart: number, queryLength: number): SearchSnippet {
  const radius = 24
  const sliceStart = Math.max(0, matchStart - radius)
  const sliceEnd = Math.min(source.length, matchStart + queryLength + radius)
  const clean = (value: string) => value.replace(/\s+/g, ' ')
  return {
    prefix: (sliceStart > 0 ? '…' : '') + clean(source.slice(sliceStart, matchStart)),
    match: source.slice(matchStart, matchStart + queryLength),
    suffix: clean(source.slice(matchStart + queryLength, sliceEnd)) + (sliceEnd < source.length ? '…' : ''),
  }
}

function selectActiveDraftPerChapter(rows: readonly DraftListAllRow[]): DraftListAllRow[] {
  const byChapter = new Map<number, DraftListAllRow[]>()
  for (const row of rows) {
    if (row.status === 'superseded' || row.status === 'archived') continue
    const bucket = byChapter.get(row.chapterNumber) ?? []
    bucket.push(row)
    byChapter.set(row.chapterNumber, bucket)
  }
  const picked: DraftListAllRow[] = []
  for (const [, list] of [...byChapter.entries()].sort(([a], [b]) => a - b)) {
    const finalized = list.find(item => item.status === 'finalized')
    const latest = [...list].sort((a, b) => b.version - a.version)[0]
    if (finalized ?? latest) picked.push((finalized ?? latest)!)
  }
  return picked
}

export async function searchCrossChapterProject(params: {
  projectSession: ProjectSessionContext
  query: string
  scope?: CrossChapterSearchScope
  caseSensitive?: boolean
}): Promise<CrossChapterSearchHit[]> {
  const query = params.query.trim()
  if (!query) return []
  const scope = params.scope ?? 'all'
  const caseSensitive = params.caseSensitive ?? false
  const projectPath = params.projectSession.projectPath

  const [blueprints, draftRows] = await Promise.all([
    ipc.invokeWithProjectSession(params.projectSession, 'db:blueprint-get-all', projectPath),
    scope === 'blueprints'
      ? Promise.resolve<DraftListAllRow[]>([])
      : ipc.invokeWithProjectSession(params.projectSession, 'db:draft-list-all', projectPath),
  ])
  const blueprintMap = new Map<number, BlueprintData>()
  for (const bp of blueprints) blueprintMap.set(bp.chapterNumber, bp)

  const hits: CrossChapterSearchHit[] = []

  if (scope !== 'blueprints') {
    const activeDrafts = selectActiveDraftPerChapter(draftRows)
    const openTabs = useEditorStore.getState().tabs.filter(
      tab => tab.projectKey && sameProjectPathKey(tab.projectKey, projectPath),
    )
    for (const draft of activeDrafts) {
      const openTab = openTabs.find(tab =>
        tab.draftId === draft.id || tab.filePath === formatResourceUri({ kind: 'draft', id: draft.id }),
      )
      let content = openTab?.content
      if (content === undefined) {
        const full = await ipc.invokeWithProjectSession(
          params.projectSession,
          'db:draft-get-full',
          draft.id,
          projectPath,
        )
        content = full?.content ?? ''
      }
      const offsets = findLiteralMatchOffsets(content, query, caseSensitive)
      if (offsets.length === 0) continue
      const bp = blueprintMap.get(draft.chapterNumber)
      const statusInfo = DRAFT_STATUS_INFO[draft.status as keyof typeof DRAFT_STATUS_INFO]
      const readOnly = Boolean(statusInfo?.readOnly)
      hits.push({
        key: `draft:${draft.id}`,
        kind: 'draft',
        chapterNumber: draft.chapterNumber,
        chapterTitle: bp?.title ?? '',
        field: 'content',
        draftId: draft.id,
        readOnly,
        matchCount: offsets.length,
        snippet: buildMatchSnippet(content, offsets[0]!, query.length),
        fullText: content,
      })
    }
  }

  if (scope !== 'drafts') {
    const blueprintFields: ReadonlyArray<'title' | 'purpose' | 'keyEvents' | 'suspenseHook'> = [
      'title',
      'purpose',
      'keyEvents',
      'suspenseHook',
    ]
    for (const bp of [...blueprints].sort((a, b) => a.chapterNumber - b.chapterNumber)) {
      for (const field of blueprintFields) {
        const textValue = bp[field] ?? ''
        const offsets = findLiteralMatchOffsets(textValue, query, caseSensitive)
        if (offsets.length === 0) continue
        hits.push({
          key: `blueprint:${bp.chapterNumber}:${field}`,
          kind: 'blueprint',
          chapterNumber: bp.chapterNumber,
          chapterTitle: bp.title,
          field,
          readOnly: false,
          matchCount: offsets.length,
          snippet: buildMatchSnippet(textValue, offsets[0]!, query.length),
          fullText: textValue,
          blueprint: bp,
        })
      }
    }
  }

  return hits.sort((a, b) => a.chapterNumber - b.chapterNumber || a.kind.localeCompare(b.kind))
}

export async function replaceCrossChapterMatches(params: {
  projectSession: ProjectSessionContext
  hits: readonly CrossChapterSearchHit[]
  selectedKeys: ReadonlySet<string>
  query: string
  replacement: string
  caseSensitive?: boolean
}): Promise<CrossChapterReplaceResult> {
  const { projectSession, hits, selectedKeys, query, replacement, caseSensitive = false } = params
  if (!query.trim()) {
    return { replacedItems: 0, replacedChapters: [], totalReplacements: 0, skippedReadOnly: 0, errors: [] }
  }
  const projectPath = projectSession.projectPath
  const selected = hits.filter(hit => selectedKeys.has(hit.key))
  let skippedReadOnly = 0
  let replacedItems = 0
  let totalReplacements = 0
  const touchedChapters = new Set<number>()
  const changedResources = new Set<'drafts' | 'blueprints'>()
  const errors: string[] = []

  const blueprintUpdates = new Map<number, BlueprintData>()
  const blueprintReplacementCounts = new Map<number, number>()

  for (const hit of selected) {
    if (hit.readOnly) {
      skippedReadOnly += 1
      continue
    }
    if (hit.kind === 'draft' && hit.draftId !== undefined) {
      const { replacedText, count } = replaceLiteralText(hit.fullText, query, replacement, caseSensitive)
      if (count === 0) continue
      try {
        const result = await ipc.invokeWithProjectSession(
          projectSession,
          'db:draft-update-content',
          hit.draftId,
          replacedText,
          countDraftUnits(replacedText),
          projectPath,
        )
        if (!result.success) {
          errors.push(`Ch.${hit.chapterNumber}: ${result.error ?? 'update failed'}`)
          continue
        }
        const uri = formatResourceUri({ kind: 'draft', id: hit.draftId })
        const openTab = useEditorStore.getState().tabs.find(
          tab => tab.projectKey && sameProjectPathKey(tab.projectKey, projectPath)
            && (tab.draftId === hit.draftId || tab.filePath === uri),
        )
        if (openTab) {
          useEditorStore.getState().syncTabContent(openTab.id, replacedText)
          useEditorStore.getState().markTabSaved(openTab.id, replacedText)
          clearCrashRecoveryEntry(projectPath, uri)
        }
        replacedItems += 1
        totalReplacements += count
        touchedChapters.add(hit.chapterNumber)
        changedResources.add('drafts')
      } catch (error) {
        errors.push(`Ch.${hit.chapterNumber}: ${error instanceof Error ? error.message : String(error)}`)
      }
    } else if (hit.kind === 'blueprint' && hit.blueprint && hit.field !== 'content') {
      const base = blueprintUpdates.get(hit.chapterNumber) ?? { ...hit.blueprint }
      const currentVal = base[hit.field] ?? ''
      const { replacedText, count } = replaceLiteralText(currentVal, query, replacement, caseSensitive)
      if (count === 0) continue
      blueprintUpdates.set(hit.chapterNumber, { ...base, [hit.field]: replacedText })
      blueprintReplacementCounts.set(
        hit.chapterNumber,
        (blueprintReplacementCounts.get(hit.chapterNumber) ?? 0) + count,
      )
    }
  }

  if (blueprintUpdates.size > 0) {
    try {
      const result = await ipc.invokeWithProjectSession(
        projectSession,
        'db:blueprint-upsert-many',
        [...blueprintUpdates.values()],
        projectPath,
      )
      if (!result.success) {
        errors.push(`Blueprints: ${result.error ?? 'update failed'}`)
      } else {
        for (const [chapterNumber, count] of blueprintReplacementCounts.entries()) {
          replacedItems += 1
          totalReplacements += count
          touchedChapters.add(chapterNumber)
        }
        changedResources.add('blueprints')
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }

  if (changedResources.size > 0) {
    globalEventBus.emit('REFRESH_RESOURCE', {
      resources: [...changedResources],
      projectPath,
      projectSession,
    })
  }

  return {
    replacedItems,
    replacedChapters: [...touchedChapters].sort((a, b) => a - b),
    totalReplacements,
    skippedReadOnly,
    errors,
  }
}
