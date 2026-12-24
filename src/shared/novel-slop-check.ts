export type SlopLevel = 'clean' | 'mild' | 'heavy'

export type SlopCategoryKey =
  | 'cliche_structure'
  | 'micro_expression'
  | 'filter_hedge'
  | 'connector_chain'
  | 'rule_of_three'
  | 'dash'
  | 'simile'
  | 'weak_action'
  | 'narrator_foil'
  | 'fragment'
  | 'camera_opener'
  | 'burstiness'

export interface SlopMetric {
  key: SlopCategoryKey
  labelZh: string
  labelEn: string
  count: number
  limit: number
  exceeded: boolean
  detailZh: string
  detailEn: string
}

export interface SlopHit {
  category: SlopCategoryKey
  labelZh: string
  labelEn: string
  match: string
  excerpt: string
  offset: number
}

export interface NovelSlopReport {
  score: number
  level: SlopLevel
  charCount: number
  sentenceCount: number
  sentenceCv: number | null
  issueCount: number
  metrics: SlopMetric[]
  hits: SlopHit[]
}

const CLICHE_STRUCTURE_RE =
  /不是[^，。！？\n“”]{1,14}而是|没有[^，。！？\n“”]{1,12}[，,]只有|表面[^，。！？\n“”]{1,10}[，,]实则|嘴上[^，。！？\n“”]{1,10}[，,]手[底里]|左手[^，。！？\n“”]{1,16}[，,]右手|更?准确地说|就在这时候|就在此时|闻言|与此同时|话音(?:落地|刚落)|话刚落|像什么都没发生过|说不清道不明|莫名地|空气仿佛凝固|令人毛骨悚然|难以言喻的|压抑得让人窒息|显然[^，。！？\n]{1,10}(?:已经|早就)/gu

const MICRO_EXPRESSION_RE =
  /动作一顿|眼皮动了动|嘴唇动了动|愣了愣|声音很轻|安安静静|嘴角勾起|瞳孔骤缩|呼吸一滞|喉结滚动|眼[里中底]闪过一丝|微微一怔|若有所思|自言自语|不由得|心[中里]一凛/gu

const FILTER_HEDGE_RE =
  /近乎|某种|不知何时|略带|隐约|似乎|毫无征兆|骤然|猛地|缓缓|严丝合缝|分毫不差|干脆利落|下意识|格外|彻底|[他她]注意到|[他她]意识到|[他她]感觉到/gu

const CONNECTOR_CHAIN_RE =
  /随后|紧接着|偏偏|于是|然而|居然|竟然|走到门口时|说来也怪/gu

// 要求顿号并列每项 ≥ 2 字，避免误伤「您、已、超、时」「一、星、差、评」类单字停顿对白
const RULE_OF_THREE_RE =
  /[^，。！？\n“”「」]{2,6}、[^，。！？\n“”「」]{2,6}、[^，。！？\n“”「」]{2,6}|歪歪扭扭|皱巴巴|硬邦邦|空荡荡|黑沉沉|慢吞吞|清清楚楚|直勾勾|明晃晃|阴森森/gu

const SIMILE_RE =
  /像[^，。！？\n“”]{1,16}|仿佛|宛如|如同|[^，。！？\n“”]{1,6}似的/gu

const WEAK_ACTION_RE = /了一下|了一瞬/gu

const NARRATOR_FOIL_RE = /(?:正常人|换[作做]常人)[^。！？\n]{1,36}却/gu

const DASH_RE = /——/gu

const CAMERA_STAGE_OPENER_RE =
  /^(?:[零一二三四五六七八九十百两\d]+(?:点|分|分钟|秒|小时|天|米)|半夜|深夜|清晨|傍晚|次日|此时|楼[上下]|屋[里外]|巷[口子]|门[外口]|街[口道]|走廊|黑暗里)/u

function excerptAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 14)
  const end = Math.min(text.length, index + length + 16)
  const snippet = text.slice(start, end).replace(/\s+/gu, ' ').trim()
  return `${start > 0 ? '…' : ''}${snippet}${end < text.length ? '…' : ''}`
}

function collectHits(
  text: string,
  regex: RegExp,
  category: SlopCategoryKey,
  labelZh: string,
  labelEn: string,
): SlopHit[] {
  const hits: SlopHit[] = []
  regex.lastIndex = 0
  let match = regex.exec(text)
  while (match !== null) {
    hits.push({
      category,
      labelZh,
      labelEn,
      match: match[0],
      excerpt: excerptAround(text, match.index, match[0].length),
      offset: match.index,
    })
    match = regex.exec(text)
  }
  return hits
}

function collectStandaloneFragments(text: string): SlopHit[] {
  const hits: SlopHit[] = []
  const fragmentRe = /(?:^|\n)([^\n“”"「」]{2,5})。(?=\s|$|\n)/gu
  let match = fragmentRe.exec(text)
  while (match !== null) {
    const inner = match[1].trim()
    if (inner.length >= 2 && inner.length <= 5 && !/^第?\d+章/u.test(inner)) {
      const offset = match.index + (match[0].startsWith('\n') ? 1 : 0)
      hits.push({
        category: 'fragment',
        labelZh: '伪深沉碎句',
        labelEn: 'Staccato fragment',
        match: `${inner}。`,
        excerpt: excerptAround(text, offset, inner.length + 1),
        offset,
      })
    }
    match = fragmentRe.exec(text)
  }
  return hits
}

function collectCameraOpeners(text: string): { narrativeCount: number; hits: SlopHit[] } {
  const hits: SlopHit[] = []
  let narrativeCount = 0
  let cursor = 0
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (line.length >= 8 && !/^[“"「『]/u.test(line)) {
      narrativeCount += 1
      const matched = CAMERA_STAGE_OPENER_RE.exec(line)
      if (matched) {
        hits.push({
          category: 'camera_opener',
          labelZh: '时间/地点分镜起手',
          labelEn: 'Stage-direction opener',
          match: matched[0],
          excerpt: excerptAround(text, cursor, Math.min(line.length, 24)),
          offset: cursor,
        })
      }
    }
    cursor += rawLine.length + 1
  }
  return { narrativeCount, hits }
}

function computeSentenceBurstiness(text: string): { sentenceCount: number; cv: number | null } {
  const sentences = text
    .split(/[。！？!?\n]+/u)
    .map(part => part.replace(/\s+/gu, '').trim())
    .filter(part => part.length >= 2)
  if (sentences.length < 8) return { sentenceCount: sentences.length, cv: null }
  const lengths = sentences.map(sentence => sentence.length)
  const mean = lengths.reduce((sum, len) => sum + len, 0) / lengths.length
  if (mean <= 0) return { sentenceCount: sentences.length, cv: null }
  const variance = lengths.reduce((sum, len) => sum + (len - mean) ** 2, 0) / lengths.length
  const cv = Number((Math.sqrt(variance) / mean).toFixed(2))
  return { sentenceCount: sentences.length, cv }
}

/**
 * Deterministic, offline, zero-token AI-slop analyzer (v2) tuned for Chinese webnovels.
 * Synthesizes Humanizer-zh / stop-slop-zh / quaiwei structural rules with fiction-specific
 * detectors: binary contrasts, stock micro-actions, filter/hedging words, explicit connector
 * chains, rule-of-three & ABB/AABB modifiers, stage-direction openers, and burstiness CV.
 */
export function analyzeNovelSlop(rawText: string): NovelSlopReport {
  const text = rawText.replace(/\r\n/gu, '\n').trim()
  const charCount = text.replace(/\s+/gu, '').length
  if (charCount === 0) {
    return {
      score: 0,
      level: 'clean',
      charCount: 0,
      sentenceCount: 0,
      sentenceCv: null,
      issueCount: 0,
      metrics: [],
      hits: [],
    }
  }

  const structureHits = collectHits(text, CLICHE_STRUCTURE_RE, 'cliche_structure', '套话 / 保姆解释', 'AI cliché / narrator explain')
  const microHits = collectHits(text, MICRO_EXPRESSION_RE, 'micro_expression', '模板微表情', 'Stock micro-action')
  const filterHits = collectHits(text, FILTER_HEDGE_RE, 'filter_hedge', '过滤词 / 雕琢副词', 'Filter / carved adverb')
  const connectorHits = collectHits(text, CONNECTOR_CHAIN_RE, 'connector_chain', '显性承接转折词', 'Explicit connector')
  const threeHits = collectHits(text, RULE_OF_THREE_RE, 'rule_of_three', '三件套 / 叠词堆砌', 'Rule of three / modifier')
  const dashHits = collectHits(text, DASH_RE, 'dash', '破折号', 'Em-dash')
  const simileHits = collectHits(text, SIMILE_RE, 'simile', '明喻偏密', 'Dense simile')
  const weakHits = collectHits(text, WEAK_ACTION_RE, 'weak_action', '弱动作「了一下」', 'Weak verb suffix')
  const foilHits = collectHits(text, NARRATOR_FOIL_RE, 'narrator_foil', '旁白对比捧人', 'Narrator foil')
  const fragmentHits = collectStandaloneFragments(text)
  const camera = collectCameraOpeners(text)
  const cameraExceeded = camera.narrativeCount >= 6 && camera.hits.length >= 4 && camera.hits.length / camera.narrativeCount > 0.3
  const { sentenceCount, cv } = computeSentenceBurstiness(text)
  const flatRhythm = charCount >= 400 && cv !== null && cv < 0.35

  // 密度类指标按章节字数等比校准（v2.1 保趣味轻约束：避免 3500–4500 字长章被短文阈值误伤）
  const filterLimit = Math.max(2, Math.floor(charCount / 750))
  const connectorLimit = Math.max(3, Math.floor(charCount / 650))
  const threeLimit = Math.max(2, Math.floor(charCount / 1000))
  const dashLimit = Math.max(2, Math.floor(charCount / 800))
  const simileLimit = Math.max(3, Math.floor(charCount / 400))
  const weakLimit = Math.max(2, Math.floor(charCount / 750))
  const fragmentLimit = Math.max(3, Math.floor(charCount / 450))

  const metrics: SlopMetric[] = [
    {
      key: 'cliche_structure',
      labelZh: '套话结构 / 保姆解释',
      labelEn: 'AI clichés & narrator explanations',
      count: structureHits.length,
      limit: 0,
      exceeded: structureHits.length > 0,
      detailZh: `命中 ${structureHits.length} 处（建议 0）`,
      detailEn: `${structureHits.length} hit(s) (target 0)`,
    },
    {
      key: 'micro_expression',
      labelZh: '模板微表情 / 动作套词',
      labelEn: 'Stock micro-expressions',
      count: microHits.length,
      limit: 0,
      exceeded: microHits.length > 0,
      detailZh: `命中 ${microHits.length} 处（建议 0）`,
      detailEn: `${microHits.length} hit(s) (target 0)`,
    },
    {
      key: 'filter_hedge',
      labelZh: '过滤词 / 雕琢副词（近乎/骤然/某种等）',
      labelEn: 'Filter words & carved adverbs',
      count: filterHits.length,
      limit: filterLimit,
      exceeded: filterHits.length > filterLimit,
      detailZh: `${filterHits.length} 处（建议 ≤ ${filterLimit}）`,
      detailEn: `${filterHits.length} (target ≤ ${filterLimit})`,
    },
    {
      key: 'connector_chain',
      labelZh: '承接转折词（随后/紧接着/偏偏/居然等）',
      labelEn: 'Explicit connector chains',
      count: connectorHits.length,
      limit: connectorLimit,
      exceeded: connectorHits.length > connectorLimit,
      detailZh: `${connectorHits.length} 处（建议 ≤ ${connectorLimit}）`,
      detailEn: `${connectorHits.length} (target ≤ ${connectorLimit})`,
    },
    {
      key: 'rule_of_three',
      labelZh: '三件套排比 / 叠词堆砌',
      labelEn: 'Rule of three & stacked modifiers',
      count: threeHits.length,
      limit: threeLimit,
      exceeded: threeHits.length > threeLimit,
      detailZh: `${threeHits.length} 处（建议 ≤ ${threeLimit}）`,
      detailEn: `${threeHits.length} (target ≤ ${threeLimit})`,
    },
    {
      key: 'camera_opener',
      labelZh: '时间/地点分镜起手（先报场景再放人）',
      labelEn: 'Time/place stage-direction openers',
      count: camera.hits.length,
      limit: 3,
      exceeded: cameraExceeded,
      detailZh: camera.narrativeCount < 6
        ? '段落较少，暂不评估'
        : `${camera.hits.length} / ${camera.narrativeCount} 段（建议 ≤ 30%）`,
      detailEn: camera.narrativeCount < 6
        ? 'Too few paragraphs to score'
        : `${camera.hits.length}/${camera.narrativeCount} paras (target ≤ 30%)`,
    },
    {
      key: 'dash',
      labelZh: '破折号密度（——）',
      labelEn: 'Em-dash density (——)',
      count: dashHits.length,
      limit: dashLimit,
      exceeded: dashHits.length > dashLimit,
      detailZh: `${dashHits.length} 处（建议 ≤ ${dashLimit}）`,
      detailEn: `${dashHits.length} (target ≤ ${dashLimit})`,
    },
    {
      key: 'simile',
      labelZh: '明喻密度（按字数宽容校准）',
      labelEn: 'Simile density (length-scaled)',
      count: simileHits.length,
      limit: simileLimit,
      exceeded: simileHits.length > simileLimit,
      detailZh: `${simileHits.length} 处（建议 ≤ ${simileLimit}）`,
      detailEn: `${simileHits.length} (target ≤ ${simileLimit})`,
    },
    {
      key: 'weak_action',
      labelZh: '弱动作后缀（了一下 / 了一瞬）',
      labelEn: 'Weak action suffix',
      count: weakHits.length,
      limit: weakLimit,
      exceeded: weakHits.length > weakLimit,
      detailZh: `${weakHits.length} 处（建议 ≤ ${weakLimit}）`,
      detailEn: `${weakHits.length} (target ≤ ${weakLimit})`,
    },
    {
      key: 'narrator_foil',
      labelZh: '旁白对比捧人（正常人…却…）',
      labelEn: 'Narrator foil contrast',
      count: foilHits.length,
      limit: 0,
      exceeded: foilHits.length > 0,
      detailZh: `命中 ${foilHits.length} 处（建议 0）`,
      detailEn: `${foilHits.length} hit(s) (target 0)`,
    },
    {
      key: 'fragment',
      labelZh: '短碎句密度（避免过度装深沉）',
      labelEn: 'Staccato fragment density',
      count: fragmentHits.length,
      limit: fragmentLimit,
      exceeded: fragmentHits.length > fragmentLimit,
      detailZh: `${fragmentHits.length} 处（建议 ≤ ${fragmentLimit}）`,
      detailEn: `${fragmentHits.length} (target ≤ ${fragmentLimit})`,
    },
    {
      key: 'burstiness',
      labelZh: '句长突发性（节律起伏）',
      labelEn: 'Sentence burstiness (CV)',
      count: flatRhythm ? 1 : 0,
      limit: 0,
      exceeded: flatRhythm,
      detailZh: cv === null ? '字数偏短，暂不评估' : `波动系数 ${cv.toFixed(2)}（≥ 0.35 更自然）`,
      detailEn: cv === null ? 'Too short to score' : `CV ${cv.toFixed(2)} (≥ 0.35 reads natural)`,
    },
  ]

  let penalty = 0
  penalty += structureHits.length * 10
  penalty += microHits.length * 8
  penalty += foilHits.length * 12
  penalty += Math.max(0, filterHits.length - filterLimit) * 5
  penalty += Math.max(0, connectorHits.length - connectorLimit) * 4
  penalty += Math.max(0, threeHits.length - threeLimit) * 5
  penalty += Math.max(0, dashHits.length - dashLimit) * 4
  penalty += Math.max(0, simileHits.length - simileLimit) * 4
  penalty += Math.max(0, weakHits.length - weakLimit) * 4
  penalty += Math.max(0, fragmentHits.length - fragmentLimit) * 4
  if (cameraExceeded) penalty += 10
  if (flatRhythm) penalty += 14

  const score = Math.min(100, penalty)
  const level: SlopLevel = score <= 15 ? 'clean' : score <= 40 ? 'mild' : 'heavy'

  const allHits = [
    ...foilHits,
    ...structureHits,
    ...microHits,
    ...(filterHits.length > filterLimit ? filterHits : []),
    ...(connectorHits.length > connectorLimit ? connectorHits : []),
    ...(threeHits.length > threeLimit ? threeHits : []),
    ...(cameraExceeded ? camera.hits : []),
    ...(dashHits.length > dashLimit ? dashHits : []),
    ...(simileHits.length > simileLimit ? simileHits : []),
    ...(weakHits.length > weakLimit ? weakHits : []),
    ...(fragmentHits.length > fragmentLimit ? fragmentHits : []),
  ].sort((left, right) => left.offset - right.offset)

  const issueCount = metrics.filter(metric => metric.exceeded).length

  return {
    score,
    level,
    charCount,
    sentenceCount,
    sentenceCv: cv,
    issueCount,
    metrics,
    hits: allHits,
  }
}

export function buildDeslopGuidancePrompt(report: NovelSlopReport, locale: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  const exceeded = report.metrics.filter(metric => metric.exceeded)
  if (exceeded.length === 0) {
    return locale === 'en-US'
      ? 'This chapter already passes all local anti-slop checks. Keep the current human cadence and concrete verbs.'
      : '本章已通过全部本地 AI 味体检项，保持当前自然口语节奏与具体动作描写即可。'
  }
  const summaryLines = exceeded.map(metric =>
    locale === 'en-US'
      ? `- ${metric.labelEn}: ${metric.detailEn}`
      : `- ${metric.labelZh}：${metric.detailZh}`,
  )
  const sampleHits = report.hits.slice(0, 10).map(hit =>
    locale === 'en-US'
      ? `  • [${hit.labelEn}] "${hit.match}" (${hit.excerpt})`
      : `  • 【${hit.labelZh}】「${hit.match}」（${hit.excerpt}）`,
  )
  if (locale === 'en-US') {
    return [
      'Rewrite to strip AI writing tics while preserving all canon facts, plot beats, and character voices:',
      ...summaryLines,
      ...(sampleHits.length > 0 ? ['Examples to rewrite directly:', ...sampleHits] : []),
      'Cut stage-direction preambles, avoid linear 3-step emotional ramps, drop filter words and binary contrasts, keep consistent plain nouns instead of synonym cycling, and never add end-of-scene summaries.',
    ].join('\n')
  }
  return [
    '请在完整保留本章剧情、鲜活吐槽、黑色幽默比喻与人物声纹的前提下，仅定向清除真正出戏的 AI 味超标项（绝不要为了去 AI 味把好玩的比喻和戏肉磨平）：',
    ...summaryLines,
    ...(sampleHits.length > 0 ? ['重点需改写位置示例：', ...sampleHits] : []),
    '改写护栏：砍掉大纲播报式长台词、偷懒微表情套词与保姆解释；主角毒舌或冷血算计时绝不替他心理洗白或道德找补；切场尽量直接进戏，章尾落在干脆的动作或台词上立刻收笔。',
  ].join('\n')
}
