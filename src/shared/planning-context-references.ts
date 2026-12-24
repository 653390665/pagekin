import type { NarrativeThreadView } from './narrative-thread'
import { writingLanguageText, type WritingLanguage } from './writing-language'

export interface KnowledgeContextHitLike {
  fileName: string
  text: string
  corpusKind?: string
}

const isTerminalThreadStatus = (status: NarrativeThreadView['status']): boolean => (
  status === 'resolved' || status === 'abandoned'
)

function threadRangePriority(thread: NarrativeThreadView, from: number, to: number): number {
  const hasAssignment = thread.assignments?.some(
    assignment => assignment.chapterNumber >= from && assignment.chapterNumber <= to,
  )
  const startsInRange = thread.targetStartChapter >= from && thread.targetStartChapter <= to
  const endsInRange = thread.targetEndChapter >= from && thread.targetEndChapter <= to
  if (hasAssignment || startsInRange || endsInRange) return 0
  if (thread.overdue) return 1
  return 2
}

/**
 * Formats active narrative thread plans overlapping `[from, to]` within strict
 * item and character caps for blueprint planning and continuity review prompts.
 */
export function formatThreadPlansForRange(
  threads: readonly NarrativeThreadView[],
  from: number,
  to: number,
  writingLanguage: WritingLanguage,
  options: { maxItems?: number; maxChars?: number; headerZh?: string; headerEn?: string } = {},
): { text: string; count: number } {
  const maxItems = options.maxItems ?? 12
  const maxChars = options.maxChars ?? 2200
  const relevant = threads
    .filter(thread => (
      !isTerminalThreadStatus(thread.status)
      && thread.targetStartChapter <= to
      && thread.targetEndChapter >= from
    ))
    .sort((left, right) => (
      threadRangePriority(left, from, to) - threadRangePriority(right, from, to)
      || left.targetStartChapter - right.targetStartChapter
      || left.targetEndChapter - right.targetEndChapter
      || left.id - right.id
    ))

  if (relevant.length === 0) return { text: '', count: 0 }

  const header = writingLanguageText(
    writingLanguage,
    options.headerZh ?? '【本区间须关注的伏笔与长线计划】',
    options.headerEn ?? '[Active foreshadowing & thread plans for this chapter range]',
  )
  const lines: string[] = []
  let usedChars = header.length + 1
  for (const thread of relevant) {
    if (lines.length >= maxItems) break
    const latestEvent = thread.events.filter(event => event.chapterNumber < from).at(-1)
    const intent = thread.authorIntent.trim().length > 200
      ? `${thread.authorIntent.trim().slice(0, 199)}…`
      : thread.authorIntent.trim()
    const line = writingLanguageText(
      writingLanguage,
      `- ${thread.title}（${thread.type}｜${thread.status}｜第${thread.targetStartChapter}–${thread.targetEndChapter}章）：${intent}${latestEvent ? `（最近推进第${latestEvent.chapterNumber}章：${latestEvent.evidence}）` : ''}`,
      `- ${thread.title} (${thread.type} | ${thread.status} | Ch. ${thread.targetStartChapter}–${thread.targetEndChapter}): ${intent}${latestEvent ? ` (latest at Ch. ${latestEvent.chapterNumber}: ${latestEvent.evidence})` : ''}`,
    )
    const nextLength = line.length + (lines.length > 0 ? 1 : 0)
    if (usedChars + nextLength > maxChars) continue
    lines.push(line)
    usedChars += nextLength
  }

  if (lines.length === 0) return { text: '', count: 0 }
  return { text: `${header}\n${lines.join('\n')}`, count: lines.length }
}

/**
 * Formats retrieved knowledge base snippets into a bounded prompt reference block.
 */
export function formatKnowledgeHitsForPrompt(
  hits: readonly KnowledgeContextHitLike[],
  writingLanguage: WritingLanguage,
  headerZh: string,
  headerEn: string,
  options: { maxItems?: number; maxSnippetChars?: number; maxChars?: number } = {},
): { text: string; count: number } {
  const maxItems = options.maxItems ?? 4
  const maxSnippetChars = options.maxSnippetChars ?? 480
  const maxChars = options.maxChars ?? 2000
  if (!Array.isArray(hits) || hits.length === 0) return { text: '', count: 0 }

  const header = writingLanguageText(writingLanguage, headerZh, headerEn)
  const blocks: string[] = []
  let usedChars = header.length + 1
  for (const hit of hits) {
    if (blocks.length >= maxItems) break
    const clean = typeof hit?.text === 'string' ? hit.text.trim() : ''
    if (!clean) continue
    const snippet = clean.length > maxSnippetChars ? `${clean.slice(0, maxSnippetChars - 1)}…` : clean
    const sourceLabel = hit.fileName || writingLanguageText(writingLanguage, '知识库资料', 'Knowledge base')
    const entry = `--- [${sourceLabel}] ---\n${snippet}`
    const nextLength = entry.length + (blocks.length > 0 ? 2 : 0)
    if (usedChars + nextLength > maxChars) continue
    blocks.push(entry)
    usedChars += nextLength
  }

  if (blocks.length === 0) return { text: '', count: 0 }
  return { text: `${header}\n${blocks.join('\n\n')}`, count: blocks.length }
}
