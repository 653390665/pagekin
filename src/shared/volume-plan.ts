/**
 * 分卷规划契约与解析辅助（主进程 Repository 与渲染进程 Architecture / Directory 共用）
 */
import type { WritingLanguage } from './writing-language'

export interface VolumeData {
  id: string
  title: string
  summary: string
  goal: string
  startChapter: number
  endChapter: number
  sortOrder: number
  createdAt?: string
  updatedAt?: string
}

export interface VolumeInput {
  id?: string
  title: string
  summary: string
  goal?: string
  startChapter: number
  endChapter: number
  sortOrder?: number
}

function asPositiveInt(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) && num >= 1 ? Math.trunc(num) : fallback
}

export function normalizeVolumeList(inputs: readonly VolumeInput[], totalChapters?: number): VolumeData[] {
  const maxChapter = totalChapters && totalChapters >= 1 ? Math.trunc(totalChapters) : undefined
  const normalized: VolumeData[] = []
  let cursor = 1
  inputs.forEach((raw, index) => {
    const title = String(raw.title ?? '').trim()
    const summary = String(raw.summary ?? '').trim()
    const goal = String(raw.goal ?? '').trim()
    if (!title && !summary && !goal) return
    const start = Math.max(1, asPositiveInt(raw.startChapter, cursor))
    const rawEnd = Math.max(start, asPositiveInt(raw.endChapter, start))
    const end = maxChapter ? Math.min(Math.max(start, rawEnd), maxChapter) : rawEnd
    const id = String(raw.id ?? '').trim() || `vol-${index + 1}`
    normalized.push({
      id,
      title: title || `第${index + 1}卷`,
      summary,
      goal,
      startChapter: start,
      endChapter: end,
      sortOrder: typeof raw.sortOrder === 'number' && Number.isFinite(raw.sortOrder) ? Math.trunc(raw.sortOrder) : index + 1,
    })
    cursor = end + 1
  })
  return normalized.sort((a, b) => a.sortOrder - b.sortOrder || a.startChapter - b.startChapter)
}

export function findVolumeForChapter(
  volumes: readonly VolumeData[],
  chapterNumber: number,
  explicitVolumeId?: string | null,
): VolumeData | undefined {
  if (explicitVolumeId) {
    const byId = volumes.find(volume => volume.id === explicitVolumeId)
    if (byId) return byId
  }
  return volumes.find(volume => chapterNumber >= volume.startChapter && chapterNumber <= volume.endChapter)
}

export function formatVolumesAsSynopsisMarkdown(
  volumes: readonly VolumeData[],
  narrativeSummary = '',
  writingLanguage: WritingLanguage = 'zh-CN',
): string {
  const sections: string[] = []
  const trimmedSummary = narrativeSummary.trim()
  if (trimmedSummary) sections.push(trimmedSummary)
  const english = writingLanguage === 'en-US'
  for (const volume of volumes) {
    const rangeLabel = english
      ? `(Chapters ${volume.startChapter}-${volume.endChapter})`
      : `（第 ${volume.startChapter}–${volume.endChapter} 章）`
    const header = `### ${volume.title}${rangeLabel}`
    const lines = [header]
    if (volume.goal.trim()) {
      lines.push(english ? `- Goal: ${volume.goal.trim()}` : `- 阶段目标：${volume.goal.trim()}`)
    }
    if (volume.summary.trim()) lines.push(volume.summary.trim())
    sections.push(lines.join('\n'))
  }
  return sections.join('\n\n').trim()
}

export function formatVolumeGuidanceForRange(
  volumes: readonly VolumeData[],
  startChapter: number,
  endChapter: number,
  writingLanguage: WritingLanguage = 'zh-CN',
): string {
  const overlapping = volumes.filter(volume => volume.endChapter >= startChapter && volume.startChapter <= endChapter)
  if (!overlapping.length) return ''
  const english = writingLanguage === 'en-US'
  const heading = english
    ? `[Active volume plan covering chapters ${startChapter}-${endChapter}]`
    : `【当前所属分卷规划（第 ${startChapter}–${endChapter} 章）】`
  const items = overlapping.map(volume => {
    const span = english
      ? `${volume.title} (Chapters ${volume.startChapter}-${volume.endChapter})`
      : `${volume.title}（第 ${volume.startChapter}–${volume.endChapter} 章）`
    return [
      span,
      volume.goal.trim() ? (english ? `Goal: ${volume.goal.trim()}` : `阶段目标：${volume.goal.trim()}`) : '',
      volume.summary.trim() ? volume.summary.trim() : '',
    ].filter(Boolean).join('\n')
  })
  return `${heading}\n${items.join('\n\n')}`
}

function unwrapJsonCandidate(rawText: string): string | null {
  const trimmed = rawText.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return trimmed
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/iu.exec(trimmed)
  if (fence?.[1]) {
    const inner = fence[1].trim()
    if (inner.startsWith('{') || inner.startsWith('[')) return inner
  }
  return null
}

function parseJsonMacroVolumeOutline(
  rawText: string,
  totalChapters: number,
): { narrativeSummary: string; volumes: VolumeData[] } | null {
  const jsonText = unwrapJsonCandidate(rawText)
  if (!jsonText) return null
  try {
    const parsed = JSON.parse(jsonText) as {
      summary?: unknown
      narrativeSummary?: unknown
      volumes?: unknown
    } | unknown[]
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.volumes)
        ? parsed.volumes
        : null
    if (!list) return null
    const rawSummary = !Array.isArray(parsed)
      ? String(parsed.summary ?? parsed.narrativeSummary ?? '').trim()
      : ''
    const volumes = normalizeVolumeList(
      list.map((entry, index) => {
        const record = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
        return {
          id: typeof record.id === 'string' && record.id.trim() ? record.id.trim() : `vol-${index + 1}`,
          title: String(record.title ?? record.name ?? '').trim(),
          summary: String(record.summary ?? record.description ?? record.plot ?? '').trim(),
          goal: String(record.goal ?? record.arcGoal ?? record.stageGoal ?? '').trim(),
          startChapter: Number(record.startChapter ?? record.start_chapter ?? 1),
          endChapter: Number(record.endChapter ?? record.end_chapter ?? totalChapters),
          sortOrder: index + 1,
        }
      }),
      totalChapters,
    )
    return { narrativeSummary: rawSummary, volumes }
  } catch {
    return null
  }
}

const VOLUME_HEADING_RE = /^(?:#{1,4}\s+)(第[0-9一二两三四五六七八九十百]+[卷部幕][\s:：—-]*[^\r\n]*|Volume\s+\d+[\s:：—-]*[^\r\n]*|Act\s+[IVX\d]+[\s:：—-]*[^\r\n]*)$/gimu
const SPAN_IN_HEADING_RE = /[（(]?(?:第\s*(\d+)\s*[–—-]\s*(\d+)\s*章|Chapters?\s*(\d+)\s*[–—-]\s*(\d+))[）)]?/iu
const GOAL_LINE_RE = /^[-*•]?\s*(?:阶段目标|卷目标|核心目标|Goal|Arc\s*goal)\s*[:：]\s*(.+)$/imu

function stripChapterSpanSuffix(title: string): string {
  return title
    .replace(/[（(]\s*(?:第\s*\d+\s*[–—-]\s*\d+\s*章|Chapters?\s*\d+\s*[–—-]\s*\d+)\s*[）)]/giu, '')
    .replace(/\s*(?:第\s*\d+\s*[–—-]\s*\d+\s*章|Chapters?\s*\d+\s*[–—-]\s*\d+)\s*$/giu, '')
    .trim()
}

export function parseMacroVolumeOutline(
  rawText: string,
  totalChapters: number,
  writingLanguage: WritingLanguage = 'zh-CN',
): { narrativeSummary: string; volumes: VolumeData[]; markdown: string } {
  const safeTotal = totalChapters >= 1 ? Math.trunc(totalChapters) : 1
  const fromJson = parseJsonMacroVolumeOutline(rawText, safeTotal)
  if (fromJson && fromJson.volumes.length > 0) {
    return {
      ...fromJson,
      markdown: formatVolumesAsSynopsisMarkdown(fromJson.volumes, fromJson.narrativeSummary, writingLanguage),
    }
  }

  const trimmed = rawText.trim()
  const matches = [...trimmed.matchAll(VOLUME_HEADING_RE)]
  if (!matches.length) {
    return { narrativeSummary: trimmed, volumes: [], markdown: trimmed }
  }

  const leadSummary = trimmed.slice(0, matches[0]!.index).trim()
  const inputs: VolumeInput[] = []
  let nextExpectedStart = 1
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index]!
    const headingLine = match[1]!.trim()
    const bodyStart = (match.index ?? 0) + match[0]!.length
    const bodyEnd = matches[index + 1]?.index ?? trimmed.length
    const bodyRaw = trimmed.slice(bodyStart, bodyEnd).trim()
    const span = SPAN_IN_HEADING_RE.exec(headingLine)
    const fallbackSize = Math.max(1, Math.floor(safeTotal / matches.length))
    const fallbackStart = nextExpectedStart
    const fallbackEnd = index === matches.length - 1 ? safeTotal : Math.min(safeTotal, fallbackStart + fallbackSize - 1)
    const parsedStart = span ? Number(span[1] ?? span[3]) : fallbackStart
    const parsedEnd = span ? Number(span[2] ?? span[4]) : fallbackEnd
    const startChapter = Math.min(safeTotal, Math.max(1, parsedStart))
    const endChapter = Math.min(safeTotal, Math.max(startChapter, parsedEnd))
    nextExpectedStart = Math.min(safeTotal, endChapter + 1)

    const goalMatch = GOAL_LINE_RE.exec(bodyRaw)
    const goal = goalMatch?.[1]?.trim() ?? ''
    const summary = goalMatch
      ? `${bodyRaw.slice(0, goalMatch.index)}${bodyRaw.slice(goalMatch.index + goalMatch[0].length)}`.trim()
      : bodyRaw

    inputs.push({
      id: `vol-${index + 1}`,
      title: stripChapterSpanSuffix(headingLine) || headingLine,
      goal,
      summary,
      startChapter,
      endChapter,
      sortOrder: index + 1,
    })
  }

  const volumes = normalizeVolumeList(inputs, safeTotal)
  return {
    narrativeSummary: leadSummary,
    volumes,
    markdown: trimmed,
  }
}
