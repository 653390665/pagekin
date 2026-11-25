/**
 * 书名候选的解析。
 *
 * 生成器返回的是散文式文本，作者要的是「几个能直接选的书名」。这里只做一件事：
 * 把一段文本拆成候选书名列表，拆不出来就返回空数组，由调用方决定怎么提示。
 *
 * 之所以单独一个模块：主进程、渲染端和测试都要用同一套判定，各写一份必然漂。
 */

/** 单个书名的长度上限，按字符算。超过的多半是句子而不是书名。 */
const MAX_TITLE_CHARS = 40
/** 下限：一个汉字以上的才可能是书名。 */
const MIN_TITLE_CHARS = 2
/** 一次最多给几个候选，多了作者反而不选。 */
const MAX_CANDIDATES = 8

/** 行首的编号、项目符号、书名号、引号都要剥掉。 */
const LEADING_MARKUP = /^(?:\s*(?:\d+[.、)）]|[（(]\s*\d+\s*[)）]|[-–—*•·]+|【[^】]*】|\[[^\]]*\])\s*)+/u
const WRAPPING_QUOTES = /^[《〈「『"'“”‘’]+|[》〉」』"'“”‘’]+$/gu
const LABEL_PREFIX = /^(?:候选|书名|推荐|标题)\s*\d*\s*[:：]\s*/u
const TRAILING_NOTE = /\s*[（(][^()（）]*(?:字|字以内|待定|可选)[^()（）]*[)）]\s*$/u
const COUNTS_AS_PROSE = /[。；;]$/u

export interface BookTitleCandidate {
  /** 清洗后的书名，可以直接写进项目名。 */
  title: string
  /** 原文那一行，用于在界面上回溯（作者可能想看完整表达）。 */
  source: string
}

/** 清掉一行里的编号、书名号、引号、说明括号。 */
export function normalizeBookTitle(raw: string): string {
  let value = raw.trim()
  value = value.replace(LEADING_MARKUP, '')
  value = value.replace(LABEL_PREFIX, '')
  value = value.replace(TRAILING_NOTE, '')
  value = value.replace(WRAPPING_QUOTES, '').trim()
  return value.replace(/[《》]/gu, '').trim()
}

/**
 * 从生成结果里挑出候选书名。
 *
 * 只接受「短、独立成行、不像句子」的行。带冒号的解释行、以句号结尾的行、
 * 以及空行都会被跳过——生成器经常在书名后面附一段说明。
 */
export function parseBookTitleCandidates(text: string): BookTitleCandidate[] {
  const seen = new Set<string>()
  const candidates: BookTitleCandidate[] = []
  for (const line of text.split(/\r?\n/u)) {
    const source = line.trim()
    if (!source) continue
    const title = normalizeBookTitle(source)
    if (!title) continue
    const chars = Array.from(title).length
    if (chars < MIN_TITLE_CHARS || chars > MAX_TITLE_CHARS) continue
    if (COUNTS_AS_PROSE.test(title)) continue
    // 冒号后面通常是对书名的解释，不是书名本身；已剥掉前缀的也一并挡掉。
    if (/[:：]/u.test(title)) continue
    if (seen.has(title)) continue
    seen.add(title)
    candidates.push({ title, source })
    if (candidates.length >= MAX_CANDIDATES) break
  }
  return candidates
}
