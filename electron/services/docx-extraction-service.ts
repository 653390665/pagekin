import path from 'node:path'
import type { Readable } from 'node:stream'
import * as yauzl from 'yauzl'

export const DOCX_MAX_ARCHIVE_ENTRIES = 10_000
export const DOCX_MAX_ENTRY_BYTES = 32 * 1024 * 1024
export const DOCX_MAX_EXTRACTED_BYTES = 64 * 1024 * 1024

export type DocxExtractionErrorCode =
  | 'DOCX_EXPANSION_LIMIT'
  | 'DOCX_INVALID_ARCHIVE'

export class DocxExtractionError extends Error {
  constructor(readonly code: DocxExtractionErrorCode) {
    super(code)
    this.name = 'DocxExtractionError'
  }
}

export interface DocxExtractionLimits {
  maxEntries: number
  maxEntryBytes: number
  maxExtractedBytes: number
}

const DEFAULT_LIMITS: Readonly<DocxExtractionLimits> = Object.freeze({
  maxEntries: DOCX_MAX_ARCHIVE_ENTRIES,
  maxEntryBytes: DOCX_MAX_ENTRY_BYTES,
  maxExtractedBytes: DOCX_MAX_EXTRACTED_BYTES,
})

function invalidArchive(): never {
  throw new DocxExtractionError('DOCX_INVALID_ARCHIVE')
}

function normalizeArchivePath(value: string): string {
  if (!value || value.includes('\0') || value.includes('\\')) invalidArchive()
  const normalized = path.posix.normalize(value.replace(/^\/+/, ''))
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    invalidArchive()
  }
  return normalized
}

function decodeXmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    nbsp: ' ',
    quot: '"',
  }
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/giu, (entity, body: string) => {
    if (body[0] !== '#') return named[body.toLowerCase()] ?? entity
    const hexadecimal = body[1]?.toLowerCase() === 'x'
    const codePoint = Number.parseInt(body.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10)
    if (!Number.isSafeInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return entity
    try {
      return String.fromCodePoint(codePoint)
    } catch {
      return entity
    }
  })
}

function readAttr(rawAttrs: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)(?:[\\w-]+:)?${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'iu').exec(rawAttrs)
  return match ? decodeXmlEntities(match[2]) : undefined
}

function headingLevelFromStyleName(value: string | undefined): number | undefined {
  if (!value) return undefined
  const normalized = value.trim().toLowerCase()
  const headingMatch = /^(?:heading|标题)\s*([1-6])$/u.exec(normalized)
  if (headingMatch) return Number.parseInt(headingMatch[1], 10)
  if (/^[1-6]$/u.test(normalized)) return Number.parseInt(normalized, 10)
  if (normalized === 'title') return 1
  if (normalized === 'subtitle') return 2
  return undefined
}

function parseStyleHeadings(stylesXml: string): Map<string, number> {
  const headings = new Map<string, number>()
  const styleBlockRe = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/giu
  for (const match of stylesXml.matchAll(styleBlockRe)) {
    const styleId = readAttr(match[1], 'styleId')
    if (!styleId) continue
    const body = match[2]
    const outlineMatch = /<w:outlineLvl\b([^>]*)\/?>/iu.exec(body)
    const outlineRaw = outlineMatch ? readAttr(outlineMatch[1], 'val') : undefined
    const outlineNum = outlineRaw !== undefined && /^\d+$/u.test(outlineRaw)
      ? Number.parseInt(outlineRaw, 10)
      : undefined
    if (outlineNum !== undefined && outlineNum >= 0 && outlineNum <= 5) {
      headings.set(styleId, outlineNum + 1)
      continue
    }
    const nameMatch = /<w:name\b([^>]*)\/?>/iu.exec(body)
    const level = headingLevelFromStyleName(nameMatch ? readAttr(nameMatch[1], 'val') : undefined)
      ?? headingLevelFromStyleName(styleId)
    if (level !== undefined) {
      headings.set(styleId, level)
    }
  }
  return headings
}

interface ParagraphState {
  chunks: string[]
  styleId?: string
  outlineLvl?: number
  hasNumPr: boolean
  suppressHeading: boolean
}

function normalizeInlineText(raw: string): string {
  return raw
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map(line => line.replace(/[\t ]+/gu, ' ').trim())
    .filter((line, index, lines) => line.length > 0 || (index > 0 && lines[index - 1].length > 0))
    .join('\n')
    .trim()
}

function formatParagraph(state: ParagraphState, styleHeadings: ReadonlyMap<string, number>): string {
  const body = normalizeInlineText(state.chunks.join(''))
  if (!body) return ''
  if (!state.suppressHeading) {
    const level = (state.outlineLvl !== undefined && state.outlineLvl >= 0 && state.outlineLvl <= 5
      ? state.outlineLvl + 1
      : undefined)
      ?? (state.styleId ? styleHeadings.get(state.styleId) ?? headingLevelFromStyleName(state.styleId) : undefined)
    if (level !== undefined && level >= 1 && level <= 6) {
      const singleLine = body.replace(/\n+/gu, ' ').trim()
      return `${'#'.repeat(level)} ${singleLine}`
    }
  }
  if (state.hasNumPr) {
    return `- ${body.replace(/\n+/gu, '\n  ')}`
  }
  return body
}

function formatTable(rows: string[][]): string {
  const nonEmptyRows = rows.filter(row => row.some(cell => cell.length > 0))
  if (nonEmptyRows.length === 0) return ''
  const colCount = Math.max(...nonEmptyRows.map(row => row.length))
  if (colCount === 0) return ''
  const escapeCell = (cell: string) => cell.replace(/\|/gu, '\\|').replace(/\n+/gu, ' / ').trim()
  const lines = nonEmptyRows.map((row) => {
    const padded = Array.from({ length: colCount }, (_, index) => escapeCell(row[index] ?? ''))
    return `| ${padded.join(' | ')} |`
  })
  if (lines.length >= 2) {
    const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`
    lines.splice(1, 0, separator)
  }
  return lines.join('\n')
}

const SKIP_CONTENT_TAGS = new Set(['w:del', 'w:instrtext', 'mc:fallback'])

export function parseDocumentXmlToText(
  documentXml: string,
  styleHeadings: ReadonlyMap<string, number> = new Map(),
): string {
  const blocks: string[] = []
  const paraStack: ParagraphState[] = []
  const tableStack: string[][][] = []
  const rowStack: string[][] = []
  const cellStack: string[][] = []

  let skipDepth = 0
  let textDepth = 0
  let cursor = 0
  const len = documentXml.length

  while (cursor < len) {
    const lt = documentXml.indexOf('<', cursor)
    if (lt === -1) {
      if (skipDepth === 0 && textDepth > 0 && paraStack.length > 0) {
        paraStack[paraStack.length - 1].chunks.push(decodeXmlEntities(documentXml.slice(cursor)))
      }
      break
    }
    if (lt > cursor && skipDepth === 0 && textDepth > 0 && paraStack.length > 0) {
      paraStack[paraStack.length - 1].chunks.push(decodeXmlEntities(documentXml.slice(cursor, lt)))
    }
    const gt = documentXml.indexOf('>', lt + 1)
    if (gt === -1) break
    cursor = gt + 1

    const rawTag = documentXml.slice(lt + 1, gt).trim()
    if (!rawTag || rawTag.startsWith('?') || rawTag.startsWith('!')) continue

    const isClosing = rawTag.startsWith('/')
    const selfClosing = !isClosing && rawTag.endsWith('/')
    const tagBody = rawTag.slice(isClosing ? 1 : 0, selfClosing ? -1 : undefined).trim()
    const spaceIdx = tagBody.search(/\s/u)
    const tagName = (spaceIdx === -1 ? tagBody : tagBody.slice(0, spaceIdx)).toLowerCase()
    const rawAttrs = spaceIdx === -1 ? '' : tagBody.slice(spaceIdx + 1)

    if (SKIP_CONTENT_TAGS.has(tagName)) {
      if (isClosing) {
        if (skipDepth > 0) skipDepth--
      } else if (!selfClosing) {
        skipDepth++
      }
      continue
    }
    if (skipDepth > 0) continue

    if (tagName === 'w:t' || tagName === 'w:deltext') {
      if (tagName === 'w:t') {
        if (isClosing) {
          if (textDepth > 0) textDepth--
        } else if (!selfClosing) {
          textDepth++
        }
      }
      continue
    }

    if (tagName === 'w:tbl') {
      if (isClosing) {
        const finishedTable = tableStack.pop()
        if (finishedTable) {
          const tableBlock = formatTable(finishedTable)
          if (tableBlock) {
            const activeCell = cellStack[cellStack.length - 1]
            if (activeCell) activeCell.push(tableBlock)
            else blocks.push(tableBlock)
          }
        }
      } else if (!selfClosing) {
        tableStack.push([])
      }
      continue
    }

    if (tagName === 'w:tr') {
      if (isClosing) {
        const finishedRow = rowStack.pop()
        const currentTable = tableStack[tableStack.length - 1]
        if (finishedRow && currentTable) currentTable.push(finishedRow)
      } else if (!selfClosing) {
        rowStack.push([])
      }
      continue
    }

    if (tagName === 'w:tc') {
      if (isClosing) {
        const finishedCell = cellStack.pop()
        const currentRow = rowStack[rowStack.length - 1]
        if (finishedCell && currentRow) {
          currentRow.push(finishedCell.join(' ').trim())
        }
      } else if (!selfClosing) {
        cellStack.push([])
      }
      continue
    }

    if (tagName === 'w:p') {
      if (isClosing) {
        const finishedPara = paraStack.pop()
        if (!finishedPara) continue
        const text = formatParagraph(finishedPara, styleHeadings)
        if (!text) continue
        const activeCell = cellStack[cellStack.length - 1]
        if (activeCell) {
          activeCell.push(text)
        } else if (paraStack.length > 0) {
          paraStack[paraStack.length - 1].chunks.push(text)
        } else {
          blocks.push(text)
        }
      } else if (!selfClosing) {
        paraStack.push({
          chunks: [],
          hasNumPr: false,
          suppressHeading: cellStack.length > 0,
        })
      }
      continue
    }

    const currentPara = paraStack[paraStack.length - 1]
    if (!currentPara || isClosing) continue

    if (tagName === 'w:pstyle') {
      currentPara.styleId = readAttr(rawAttrs, 'val')
    } else if (tagName === 'w:outlinelvl') {
      const val = readAttr(rawAttrs, 'val')
      if (val !== undefined && /^\d+$/u.test(val)) {
        currentPara.outlineLvl = Number.parseInt(val, 10)
      }
    } else if (tagName === 'w:numpr') {
      currentPara.hasNumPr = true
    } else if (tagName === 'w:tab') {
      currentPara.chunks.push(' ')
    } else if (tagName === 'w:br' || tagName === 'w:cr') {
      currentPara.chunks.push('\n')
    }
  }

  return blocks.join('\n\n').replace(/\n{3,}/gu, '\n\n').trim()
}

function openArchive(buffer: Buffer): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, {
      autoClose: false,
      lazyEntries: true,
      decodeStrings: true,
      validateEntrySizes: true,
      strictFileNames: true,
    }, (error, zip) => {
      if (error || !zip) reject(new DocxExtractionError('DOCX_INVALID_ARCHIVE'))
      else resolve(zip)
    })
  })
}

function indexEntries(zip: yauzl.ZipFile, limits: DocxExtractionLimits): Promise<Map<string, yauzl.Entry>> {
  return new Promise((resolve, reject) => {
    const entries = new Map<string, yauzl.Entry>()
    const fail = (error: unknown) => {
      zip.close()
      reject(error instanceof DocxExtractionError ? error : new DocxExtractionError('DOCX_INVALID_ARCHIVE'))
    }
    zip.once('error', fail)
    zip.on('entry', (entry: yauzl.Entry) => {
      try {
        if (entries.size >= limits.maxEntries) {
          throw new DocxExtractionError('DOCX_EXPANSION_LIMIT')
        }
        const name = normalizeArchivePath(entry.fileName)
        if (entry.isEncrypted()) invalidArchive()
        if (entries.has(name)) invalidArchive()
        entries.set(name, entry)
        zip.readEntry()
      } catch (error) {
        fail(error)
      }
    })
    zip.once('end', () => resolve(entries))
    zip.readEntry()
  })
}

async function readXmlEntry(
  zip: yauzl.ZipFile,
  entry: yauzl.Entry,
  limits: DocxExtractionLimits,
  consumed: { bytes: number },
): Promise<string> {
  if (entry.uncompressedSize > limits.maxEntryBytes
    || entry.uncompressedSize > limits.maxExtractedBytes - consumed.bytes) {
    throw new DocxExtractionError('DOCX_EXPANSION_LIMIT')
  }
  const stream = await new Promise<Readable>((resolve, reject) => {
    zip.openReadStream(entry, (error, opened) => {
      if (error || !opened) reject(new DocxExtractionError('DOCX_INVALID_ARCHIVE'))
      else resolve(opened)
    })
  })
  const chunks: Buffer[] = []
  let entryBytes = 0
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    entryBytes += bytes.length
    if (entryBytes > limits.maxEntryBytes || entryBytes > limits.maxExtractedBytes - consumed.bytes) {
      stream.destroy()
      throw new DocxExtractionError('DOCX_EXPANSION_LIMIT')
    }
    chunks.push(bytes)
  }
  consumed.bytes += entryBytes
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch {
    throw new DocxExtractionError('DOCX_INVALID_ARCHIVE')
  }
}

/** Extracts clean text, headings, lists and Markdown tables from a `.docx` WordprocessingML archive. */
export async function extractDocxText(
  archive: Buffer,
  overrides: Partial<DocxExtractionLimits> = {},
): Promise<string> {
  const limits = { ...DEFAULT_LIMITS, ...overrides }
  if (!Buffer.isBuffer(archive) || archive.length === 0) invalidArchive()
  const zip = await openArchive(archive)
  try {
    const entries = await indexEntries(zip, limits)
    const documentEntry = entries.get('word/document.xml')
    if (!documentEntry) invalidArchive()
    const consumed = { bytes: 0 }
    const documentXml = await readXmlEntry(zip, documentEntry, limits, consumed)
    const stylesEntry = entries.get('word/styles.xml')
    const stylesXml = stylesEntry ? await readXmlEntry(zip, stylesEntry, limits, consumed) : ''
    const styleHeadings = stylesXml ? parseStyleHeadings(stylesXml) : new Map<string, number>()
    return parseDocumentXmlToText(documentXml, styleHeadings)
  } catch (error) {
    if (error instanceof DocxExtractionError) throw error
    throw new DocxExtractionError('DOCX_INVALID_ARCHIVE')
  } finally {
    zip.close()
  }
}
