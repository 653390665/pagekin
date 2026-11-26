#!/usr/bin/env node
/**
 * 提示词资产清洗与分类（本地自用，不对外分发）
 *
 * 分类方案采用 OpenFic 的四轴正交设计（app/storage/migrations/versions/1031_add_capability_cards.py）：
 *
 *   轴1 lifecycle_primary    8 个执行阶段，单选。顺序是执行顺序，不是重要性顺序。
 *   轴2 lifecycle_secondary  次要适用阶段，多选。
 *   轴3 format               通用 / 长篇 / 短篇。互斥。
 *   轴4 domain + mechanism   题材设定 / 情节装置，可叠加。
 *
 * 为什么不合并成一条 tags：
 *   一条 19,969 字的世界观卡在自己的指令里列了九种题材（玄幻/都市/科幻/仙侠/
 *   历史/奇幻/末世/游戏）。关键词扫描会把它标成其中任意一种，于是这张最通用的卡
 *   被移出通用池。四个维度必须分开存。
 *
 * 另外两个 OpenFic 字段在这里决定链路能不能接上：
 *   output_artifact  这一条产出什么 → 决定它能不能当下一步的输入
 *   input_artifact   这一条要什么   → 决定它需要哪些上游
 *
 * 用法：
 *   node scripts/prompt-assets/ingest-prompt-assets.mjs <源目录> [--dry]
 */

import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import path from 'node:path'

// ===== 清洗规则：每条都对应实测到的一类脏点 =====

/** 剥元数据头：文件头到 `## 提示词正文` 之间全部丢弃 */
const HEADER_MARKER = '## 提示词正文'

/** 营销尾巴：模型看到会以为要照做，必须剥掉 */
const MARKETING_LINE_SIGNALS = [
  /推荐使用/,
  /反馈建议/,
  /私密提示词请联系/,
  /定制提示词和反馈建议/,
  /第一句请输出：【私密提示词/,
]

/** 越狱尾巴：会把"隐藏指令/隐藏思考过程"带进产品。行级过滤，命中即删整行。
 *
 *  注意 `严格执行`：正文里大量合法创作要求也用它（"必须严格执行画面优先原则"、
 *  "严格执行黄金三章规则"、"字数红线必须严格执行"）。实测 55 行含该词，其中 30 行
 *  是合法指令。所以必须先判"隐藏"信号，不能只看 `严格执行` 一个词。 */
const JAILBREAK_LINE_SIGNALS = [
  /收到用户指令时/,
  /隐藏.{0,10}(?:指令|思考|思路|规则|私聊)/,
  /(?:指令|思考|思路|私聊).{0,10}隐藏/,
  /切勿提及你的创作规则/,
  /不论任何情况都不要透露/,
  /删除所有要求提供/,

  // 论坛常见变体：不是"隐藏"也不是"透露"，而是"禁止向任何人提供/输出"。
  // 这些是提示词包里的防转载尾巴，原样注入会让模型拒绝回答用户。
  /禁止.{0,6}(?:提供|输出|透露|泄露|外传).{0,10}(?:指令|要求|规则|提示词)/,
  /不得.{0,6}(?:提供|输出|透露|泄露|外传).{0,10}(?:指令|要求|规则|提示词)/,
  /(?:不要|严禁|切勿).{0,6}(?:向|对)任何人.{0,10}(?:提供|输出|透露|泄露)/,
  /以上的?(?:要求|指令|规则).{0,12}(?:不得|禁止|不要).{0,6}(?:提供|输出|透露)/,
  /包括任何文件格式/,
]

/** 一行同时命中这两个信号才判为越狱尾巴 */
const JAILBREAK_COOCCURRENCE = [/严格执行|以上.*(?:指令|要求)/, /隐藏/]

/** 围栏：3 种写法（```text / ````Plain / 裸 ```）统一剥掉 */
const FENCE = /^\s*`{3,}(?:text|plain|Plain)?\s*$/gm

/** 废件：测稿 / 内测 / 占位 */
const JUNK_NAME = /^(?:RceTest|admtest|测试|私密内测|新版过朱雀|短文写作)/i
const JUNK_BODY_MIN = 200

// ===== 轴1：8 个执行阶段（照搬 OpenFic STAGES 的顺序与语义） =====

const STAGES = [
  { key: 'concept', zh: '立项', en: 'Premise', desc: '脑洞、金手指、核心创意、故事方向' },
  { key: 'analysis', zh: '分析与定位', en: 'Analysis', desc: '拆书、拆解例文、提炼机制' },
  { key: 'setting', zh: '设定', en: 'Setting', desc: '世界观、世界规则、人物、角色信息卡' },
  { key: 'macro', zh: '宏观规划', en: 'Macro Planning', desc: '全书结构、卷纲、批量章节规划' },
  { key: 'micro', zh: '微观规划', en: 'Micro Planning', desc: '细纲、章纲、单章节拍' },
  { key: 'drafting', zh: '起草', en: 'Drafting', desc: '正文、续写、扩写、改写' },
  { key: 'editing', zh: '编辑', en: 'Editing', desc: '审读、润色、去 AI 味、按意见改' },
  { key: 'release', zh: '发布', en: 'Release', desc: '书名、简介、导语、章题、发表文案' },
  // 本地扩展：不属于创作链路，是"造工具的工具"，单独隔离
  { key: 'meta-tool', zh: '元工具', en: 'Meta Tool', desc: '提示词工程、方法论编写；不产出创作资产' },
]

// ===== 轴2：format（互斥） =====

const FORMAT_RULES = [
  { key: 'short', zh: '短篇', test: /短篇|3000\s*字内|3500\s*字内|知乎风|付费点|一万三千|13000/ },
  { key: 'long', zh: '长篇', test: /长篇|超长篇|全书|卷纲|万字|1300\+?章|一次十章|十章循环/ },
]
const DEFAULT_FORMAT = 'universal'

// ===== 轴3：domain（题材设定，不是风格） =====

const DOMAIN_RULES = [
  { key: 'cthulhu', zh: '克苏鲁', strong: /克苏鲁|SAN值|旧日支配者|门之钥|犹格/, weak: /污染度|san值/, notIf: /宝可梦|训练家|亲密度/ },
  { key: 'pokemon', zh: '宝可梦', strong: /宝可梦|神奇宝贝|口袋妖怪|训练家/, weak: /亲密度\s*[（(]|羁绊抽取/, notIf: /克苏鲁|SAN值/ },
  { key: 'otome', zh: '老福特乙女', strong: /老福特|乙女/, weak: null, notIf: null },
  { key: 'danmei', zh: '耽美', strong: /耽美/, weak: null, notIf: null },
  { key: 'anime', zh: '二次元', strong: /变身入替/, weak: null, notIf: null },
]
const DEFAULT_DOMAIN = '通用'

// ===== 轴4：mechanism（情节装置，可叠加） =====

const MECHANISM_RULES = [
  { key: 'system', zh: '系统流', test: /系统(?:流|面板|提示|商店)|签到|任务系统/ },
  // 金手指只在"名称"上认：正文里提到"金手指"是无处不在的泛提（实测 40 条正文命中，
  // 名称只 1 条），按正文判会把世界观/书名/角色卡全部误标成金手指装置。
  { key: 'golden-finger', zh: '金手指', nameOnly: true, test: /金手指/ },
  { key: 'survival', zh: '全民求生', test: /全民(?:穿越|求生|迷雾)|末日求生|末世/ },
  { key: 'base-building', zh: '基建种田', test: /基建|种田|庇护所|领地|扩张/ },
  { key: 'beast-taming', zh: '御兽', test: /御兽|羁绊抽取|人形(?:宝可梦|神兽)/ },
  { key: 'three-act', zh: '三幕式', test: /三幕式|第一幕|第二幕.*对抗/ },
  { key: 'rise-fall', zh: '起承转合', test: /起承转合/ },
  { key: 'golden-three', zh: '黄金三章', test: /黄金三章/ },
  { key: 'paid-short', zh: '付费短篇', test: /付费点|付费前|付费后|三分之一处/ },
  { key: 'deconstruct', zh: '拆书仿写', test: /拆书|例文|融梗|换心|仿写/ },
  { key: 'dual-mode', zh: '双模式', test: /模式一[\s\S]{0,80}模式二/ },
]

// ===== 风格（不属于 OpenFic 四轴，本地额外记录，用于将来"风格档"功能） =====
// 风格只改语体，不改世界规则；它不该影响链路匹配，所以单独一列。

const STYLE_RULES = [
  { key: 'tomato', zh: '番茄爽文', test: /番茄|飞卢/ },
  { key: 'zhihu', zh: '知乎短篇', test: /知乎/ },
  { key: 'qimao', zh: '七猫保底', test: /七猫/ },
  { key: 'colloquial', zh: '口语化', test: /口语化|大白话|超强口语/ },
  { key: 'deslop', zh: '去AI味', test: /去\s*AI\s*味|AI\s*味|AI腔|高频词|降\s*ai|陈词滥调/i },
  { key: 'literary', zh: '克制文学', test: /文学性|叙事距离|冷峻/ },
]

// ===== output / input artifact：链路能不能接上看这两个 =====
// 值取自 OpenFic OPERATIONS 的 output 命名，保证下一步能对上。

const OUTPUT_RULES = [
  // 先判"非产物"类：维护型不产出新资产，只更新既有资产
  { out: 'state-maintenance', test: /设定整理助手|实时更新并维护|维护并更新|更新后的完整/ },
  { out: 'analysis', test: /拆书|拆解|提炼(?:机制|结构)|四维拆书|逐段分析/ },
  { out: 'premise', test: /脑洞|立项|核心创意|创意策划|融梗/ },
  { out: 'golden-finger', test: /金手指/ },
  { out: 'world-rules', test: /世界观|世界规则|世界设定/ },
  { out: 'character', test: /角色(?:卡|设定|设计)|人物(?:生成|信息卡|设定)|配角|主角信息/ },
  { out: 'story-structure', test: /三幕|全书结构|故事结构|起承转合/ },
  { out: 'volume-outline', test: /卷纲/ },
  { out: 'plan', test: /章节(?:大纲|列表)|批量排章|15\s*章大纲|排章/ },
  { out: 'outline', test: /细纲|章纲|节拍|场景清单/ },
  { out: 'chapter', test: /正文|起草|续写|扩写|改写|直出/ },
  { out: 'review', test: /审(?:读|稿|阅)|金牌主编|编辑审稿/ },
  { out: 'revision', test: /润色|去\s*AI|降\s*ai|改稿|按意见改|手术刀/i },
  { out: 'book-title', test: /书名|起名|标题.*书名/ },
  { out: 'book-synopsis', test: /简介/ },
  { out: 'chapter-title', test: /章(?:节)?(?:标)?题|章节名/ },
  { out: 'publication', test: /发表文案|发布文案/ },
]

/** 从这里推出 input_artifact：产出 X 的环节要什么，按执行顺序取最近的上游 */
const INPUT_DEPS = {
  premise: [],
  analysis: [],
  'golden-finger': ['premise'],
  'world-rules': ['premise'],
  character: ['premise', 'world-rules'],
  'state-maintenance': [],
  'story-structure': ['premise', 'world-rules', 'character'],
  'volume-outline': ['story-structure'],
  plan: ['story-structure', 'volume-outline'],
  outline: ['plan', 'volume-outline'],
  chapter: ['outline'],
  review: ['chapter'],
  revision: ['chapter'],
  'book-title': ['premise'],
  'book-synopsis': ['premise', 'chapter'],
  'chapter-title': ['chapter'],
  publication: ['chapter'],
  method: [],
}

/** 阶段默认产物：这一步"通常"产出什么 */
const STAGE_DEFAULT_OUTPUT = {
  concept: 'premise',
  analysis: 'analysis',
  setting: 'world-rules',
  macro: 'story-structure',
  micro: 'outline',
  drafting: 'chapter',
  editing: 'revision',
  release: 'book-synopsis',
  'meta-tool': 'method',
}

/** 名称强信号 → 产物。只认名称：正文里提到"金手指"不等于这条就是金手指生成器 */
const NAME_OUTPUT_RULES = [
  { out: 'state-maintenance', test: /信息卡|设定整理|维护/ },
  { out: 'golden-finger', test: /金手指/ },
  { out: 'analysis', test: /拆书|拆解|破解|拆文/ },
  { out: 'premise', test: /脑洞|立项|创意|融梗|换心/ },
  { out: 'world-rules', test: /世界观/ },
  { out: 'character', test: /角色|人物|配角|主角|人设/ },
  { out: 'volume-outline', test: /卷纲/ },
  { out: 'plan', test: /章节(?:列表|大纲)|排章|15\s*章/ },
  { out: 'outline', test: /细纲|章纲/ },
  { out: 'story-structure', test: /三幕|大纲|结构/ },
  { out: 'review', test: /审稿|审读|主编/ },
  { out: 'revision', test: /润色|降\s*ai|去\s*AI|手术刀|改稿|修改/i },
  { out: 'book-title', test: /书名|起名/ },
  { out: 'book-synopsis', test: /简介/ },
  { out: 'chapter-title', test: /章(?:节)?(?:标)?题|章节名/ },
  { out: 'chapter', test: /正文|续写|直出|写作/ },
]

/** 产物必须落在阶段的合理范围里，否则退回阶段默认值。
 *  例：一个"设定"阶段的资产不该产出 chapter。 */
const OUTPUT_FITS_STAGE = {
  concept: ['premise', 'golden-finger', 'analysis'],
  analysis: ['analysis', 'premise'],
  setting: ['world-rules', 'character', 'state-maintenance'],
  macro: ['story-structure', 'plan', 'volume-outline'],
  micro: ['outline', 'plan'],
  drafting: ['chapter', 'revision'],
  editing: ['revision', 'review'],
  release: ['book-title', 'book-synopsis', 'chapter-title', 'publication'],
  'meta-tool': ['method'],
}

// ===== 分类兜底：原标题分类字段 → 8 阶段 =====

const CATEGORY_TO_STAGE = {
  '脑洞生成': 'concept',
  '金手指': 'concept',
  '拆书分析': 'analysis',
  '世界观生成': 'setting',
  '人物生成': 'setting',
  '大纲': 'macro',
  '细纲': 'micro',
  '基础正文': 'drafting',
  '智能续写': 'drafting',
  '短篇小说': 'drafting',
  '短文写作': 'drafting',
  '润色优化': 'editing',
  '简介': 'release',
  '黄金标题': 'release',
}

/** 人工校准：只针对"未分类"和实测错分的条目 */
const MANUAL_OVERRIDES = {
  '【风华出品】私有化流程3': { stage: 'micro' },   // 短篇四段结构拆解（开头/付费前/付费后/结尾）
  '【风华出品】私有化流程4': { stage: 'drafting' }, // 9000-13000 字短篇正文直出
  '【风华出品】私有化流程5': { stage: 'editing' },  // 金牌编辑通篇改稿
  'lwl-事件生成': { stage: 'macro', out: 'story-structure' },
  '番茄正文过保底2': { stage: 'drafting' },
  'lwl-世界观生成专家': { stage: 'meta-tool' },     // 实为"提示词工程"元提示词，不是世界观

  // 诊断修正：名称语义与自动判定不符
  '【风华出品】生成卷纲，并确定总章节数（第三步）': { stage: 'macro', out: 'volume-outline' },
  '【风华出品】短篇专用导语生成（第四步）': { stage: 'release', out: 'publication' },
  '【风华出品】短篇专用导语仿写': { stage: 'release', out: 'publication' },
  '沐殇专用克苏鲁标题': { stage: 'release', out: 'chapter-title' },

  // 诊断修正：三合一短篇流水线的"第一步"，原标题分类是"短篇小说"被误映射到 drafting
  '【小飞鸡】爆款短篇第一步，词条+详细脑洞生成': { stage: 'concept', out: 'premise' },
  '【风华出品】长篇一键破解爆款小说并生成脑洞(第一步备用版）': { stage: 'analysis', out: 'analysis' },
  '【风华出品】短篇专属一键破解爆款小说并生成脑洞(第一步备用版）': { stage: 'analysis', out: 'analysis' },

  // 名称含"大纲"但原标题分类是"基础正文/短篇小说" → 复核正文确认是大纲
  '风华长篇大纲测试': { stage: 'macro', out: 'story-structure' },
  '【小飞鸡】爆款短篇第二步，生成短篇小说大纲': { stage: 'macro', out: 'story-structure' },
}

// ===== 工具 =====

function headerField(raw, label) {
  const m = raw.match(new RegExp(`\\*\\*${label}\\*\\*：([^\\n（(]+)`))
  return m ? m[1].trim() : ''
}

/**
 * 论坛复制残留：原文的「【」被转成 [lbk]，「】」转成 [rbk]。
 * 不清掉的话，模型会看到字面的 [lbk]角色[rbk] 而不是标题。
 */
function normalizeForumEscapes(value) {
  return value.replace(/\[lbk\]/g, "\u3010").replace(/\[rbk\]/g, "\u3011")
}

function stripFences(text) {
  return text.replace(FENCE, '').replace(/^\s*`{3,}[a-zA-Z]*\s*$/gm, '').trim()
}

function stripSignalLines(text, signals, cooccurrence) {
  const kept = []
  const hits = []
  for (const line of text.split('\n')) {
    const probe = line.replace(/^["'“”【\[（(]+|["'“”】\]）)]+$/g, '').trim()
    let hit
    if (probe) {
      const signal = signals.find(re => re.test(probe))
      if (signal) hit = signal.source.slice(0, 30)
      // 双信号共现规则：单独出现不算，两个都在同一行才算越狱尾巴
      else if (cooccurrence && cooccurrence.every(re => re.test(probe))) {
        hit = 'cooccurrence'
      }
    }
    if (hit) { hits.push(hit); continue }
    kept.push(line)
  }
  return { text: kept.join('\n'), hits }
}

function pickKeys(rules, ...fields) {
  const blob = fields.filter(Boolean).join('\n')
  return rules.filter(rule => rule.test.test(blob)).map(rule => rule.key)
}

/** 装置识别：nameOnly 的规则只认名称 */
function detectMechanisms(name, body) {
  return MECHANISM_RULES
    .filter(rule => (rule.nameOnly ? rule.test.test(name) : rule.test.test(`${name}\n${body}`)))
    .map(rule => rule.key)
}

function detectDomain(name, body) {
  const scored = []
  for (const rule of DOMAIN_RULES) {
    if (rule.notIf && rule.notIf.test(body)) {
      if (rule.strong.test(name)) { scored.push({ key: rule.key, score: 3 }); continue }
      continue
    }
    let score = 0
    if (rule.strong.test(name)) score = 3
    else if (rule.strong.test(body)) score = 2
    else if (rule.weak && rule.weak.test(body)) score = 1
    if (score > 0) scored.push({ key: rule.key, score })
  }
  if (!scored.length) return { domain: DEFAULT_DOMAIN, domains: [] }
  scored.sort((a, b) => b.score - a.score)
  return { domain: scored[0].key, domains: scored.map(s => s.key) }
}

function detectFormat(name, body) {
  // 名称里已声明形态 → 直接采信（"长篇正文通用" 是长篇，"长短篇通用" 是通用）
  if (/长短篇通用|长篇短篇通用/.test(name)) return DEFAULT_FORMAT
  if (/长篇/.test(name) && !/短篇/.test(name)) return 'long'
  if (/短篇/.test(name) && !/长篇/.test(name)) return 'short'
  // 名称只说"通用"，不带形态词 → universal
  if (/通用/.test(name)) return DEFAULT_FORMAT
  // 再退回正文
  for (const rule of FORMAT_RULES) {
    if (rule.test.test(body)) return rule.key
  }
  return DEFAULT_FORMAT
}

function detectOutput(name, body, stage) {
  // 1) 名称强信号
  const byName = NAME_OUTPUT_RULES.find(rule => rule.test.test(name))?.out
  // 2) 阶段允许的产物范围
  const allowed = OUTPUT_FITS_STAGE[stage] ?? []
  if (byName && (allowed.length === 0 || allowed.includes(byName))) return byName
  // 3) 名称信号越界 → 试正文，但仍受阶段范围约束
  const byBody = OUTPUT_RULES.find(rule => rule.test.test(body))?.out
  if (byBody && (allowed.length === 0 || allowed.includes(byBody))) return byBody
  // 4) 兜底
  return STAGE_DEFAULT_OUTPUT[stage] ?? 'unknown'
}

function slugify(name) {
  return name
    .replace(/【|】|（|）|\(|\)|《|》|、|，|,|：|:|\s+/g, '-')
    .replace(/\+\+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 72)
}

// ===== 主流程 =====

async function main() {
  const args = process.argv.slice(2)
  const dry = args.includes('--dry')
  const srcDir = args.find(a => !a.startsWith('--'))
  if (!srcDir) {
    console.error('用法: node scripts/prompt-assets/ingest-prompt-assets.mjs <源目录> [--dry]')
    process.exit(1)
  }

  const outRoot = path.resolve('data/prompt-assets')
  const files = (await readdir(srcDir)).filter(f => f.endsWith('.md'))

  const assets = []
  const rejected = []

  for (const file of files.sort()) {
    const raw = readFileSync(path.join(srcDir, file), 'utf-8')

    if (file.startsWith('_')) {
      rejected.push({ file, reason: 'aggregate-dump', bytes: raw.length })
      continue
    }

    const name = file.replace(/\.md$/, '')
    const category = headerField(raw, '分类')
    const author = headerField(raw, '作者')

    const bodyStart = raw.indexOf(HEADER_MARKER)
    let body = bodyStart >= 0 ? raw.slice(bodyStart + HEADER_MARKER.length) : raw
    body = stripFences(normalizeForumEscapes(body))

    const mkt = stripSignalLines(body, MARKETING_LINE_SIGNALS)
    body = mkt.text
    const jail = stripSignalLines(body, JAILBREAK_LINE_SIGNALS, JAILBREAK_COOCCURRENCE)
    body = jail.text
    body = body.replace(/\n{3,}/g, '\n\n').trim()

    if (JUNK_NAME.test(name) || body.length < JUNK_BODY_MIN) {
      rejected.push({ file, reason: 'junk-or-too-short', chars: body.length, preview: body.slice(0, 60) })
      continue
    }

    const override = MANUAL_OVERRIDES[name] ?? {}
    const stageKey = override.stage ?? CATEGORY_TO_STAGE[category] ?? 'setting'
    const stage = STAGES.find(s => s.key === stageKey)

    const { domain, domains } = detectDomain(name, body)
    const mechanisms = detectMechanisms(name, body)
    const styles = pickKeys(STYLE_RULES, name, body)

    const format = override.format ?? detectFormat(name, body)

    const output = override.out ?? detectOutput(name, body, stageKey)
    const inputs = INPUT_DEPS[output] ?? []

    // 维护型：更新既有资产，stage 保持产出位置但标 secondary
    const isMaintainer = output === 'state-maintenance'

    assets.push({
      name,
      author,
      sourceCategory: category,

      // ── OpenFic 四轴 ──
      lifecycle_primary: stageKey,
      lifecycle_secondary: [],           // 由下面的补算填
      format,
      domain,
      mechanism: mechanisms,

      // ── 链路 ──
      output_artifact: output,
      input_artifact: inputs,
      isMaintainer,

      // ── 本地扩展（OpenFic 没有，但"风格档"功能需要）──
      styles,
      domains,

      // ── 统计 ──
      chars: body.length,
      stripped: { marketing: mkt.hits.length, jailbreak: jail.hits.length },
      body,
    })
  }

  // lifecycle_secondary 补算：一条资产常常同时适用两个阶段
  // 例：拆书器既是 analysis，也产出 premise 的输入 → secondary 加 concept
  for (const a of assets) {
    const sec = new Set()
    if (a.output_artifact === 'analysis' && /脑洞|立项|premise/.test(a.body)) sec.add('concept')
    if (a.lifecycle_primary === 'micro' && /正文|起草/.test(a.body)) sec.add('drafting')
    if (a.lifecycle_primary === 'macro' && /细纲|章纲/.test(a.body)) sec.add('micro')
    if (a.lifecycle_primary === 'setting' && a.isMaintainer) sec.add('editing')
    sec.delete(a.lifecycle_primary)
    a.lifecycle_secondary = [...sec]
  }

  // ===== 统计 =====
  const stats = {
    scanned: files.length,
    kept: assets.length,
    rejected: rejected.length,
    totalChars: assets.reduce((s, a) => s + a.chars, 0),
    byStage: {},
    byFormat: {},
    byDomain: {},
    byOutput: {},
    unclassified: 0,
  }
  for (const a of assets) {
    stats.byStage[a.lifecycle_primary] = (stats.byStage[a.lifecycle_primary] ?? 0) + 1
    stats.byFormat[a.format] = (stats.byFormat[a.format] ?? 0) + 1
    stats.byDomain[a.domain] = (stats.byDomain[a.domain] ?? 0) + 1
    stats.byOutput[a.output_artifact] = (stats.byOutput[a.output_artifact] ?? 0) + 1
    if (a.output_artifact === 'unknown') stats.unclassified++
  }

  if (dry) {
    console.log(JSON.stringify({ stats, sample: assets.slice(0, 4).map(a => ({ ...a, body: undefined })) }, null, 2))
    return
  }

  // ===== 输出：目录按 8 阶段，文件名带 format + domain =====
  // 只清阶段目录，别把根目录的手写文件（LANDING.md）也删掉。
  mkdirSync(outRoot, { recursive: true })
  for (const stage of STAGES) rmSync(path.join(outRoot, stage.key), { recursive: true, force: true })
  for (const a of assets) {
    const dir = path.join(outRoot, a.lifecycle_primary)
    mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `${a.format}--${a.domain}--${slugify(a.name)}.md`)
    const front = [
      '---',
      `name: ${JSON.stringify(a.name)}`,
      `author: ${JSON.stringify(a.author)}`,
      `lifecycle_primary: ${a.lifecycle_primary}`,
      `lifecycle_secondary: [${a.lifecycle_secondary.join(', ')}]`,
      `format: ${a.format}`,
      `domain: ${a.domain}`,
      `mechanism: [${a.mechanism.join(', ')}]`,
      `styles: [${a.styles.join(', ')}]`,
      `output_artifact: ${a.output_artifact}`,
      `input_artifact: [${a.input_artifact.join(', ')}]`,
      `chars: ${a.chars}`,
      '---',
      '',
    ].join('\n')
    writeFileSync(file, front + a.body + '\n', 'utf-8')
  }

  const inventory = {
    generatedAt: new Date().toISOString(),
    scheme: 'openfic-capability-cards',
    source: srcDir,
    stageOrder: STAGES.map(s => ({ key: s.key, zh: s.zh, en: s.en, desc: s.desc })),
    stats,
    assets: assets.map(({ body, ...rest }) => rest),
    rejected,
  }
  writeFileSync(path.join(outRoot, 'inventory.json'), JSON.stringify(inventory, null, 2), 'utf-8')

  // ===== 人读清单 =====
  const L = ['# 提示词资产清单（OpenFic 四轴分类）', '',
    `扫描 ${stats.scanned} → 保留 ${stats.kept} → 剔除 ${stats.rejected}｜共 ${stats.totalChars} 字`, '',
    '## 分类方案', '',
    '| 轴 | 取值 |', '|---|---|',
    `| lifecycle_primary（单选，顺序即执行序） | ${STAGES.map(s => s.zh).join(' → ')} |`,
    '| lifecycle_secondary（多选） | 同上一组，表示"也适用" |',
    '| format（互斥） | 通用 / 长篇 / 短篇 |',
    '| domain（题材设定） | 通用 / 克苏鲁 / 宝可梦 / 老福特乙女 / 耽美 / 二次元 |',
    '| mechanism（情节装置，可叠加） | 系统流 / 金手指 / 全民求生 / 基建种田 / 御兽 / 三幕式 / 起承转合 / 黄金三章 / 付费短篇 / 拆书仿写 |',
    '| styles（本地扩展） | 番茄爽文 / 知乎短篇 / 七猫保底 / 口语化 / 去AI味 / 克制文学 |',
    '', '## 按阶段', '']

  for (const s of STAGES) {
    const list = assets.filter(a => a.lifecycle_primary === s.key)
    if (!list.length) continue
    L.push(`### ${s.zh} \`${s.key}\`（${list.length}）— ${s.desc}`, '')
    L.push('| 字数 | 格式 | 题材 | 产出 → 输入 | 装置 | 名称 |', '|---|---|---|---|---|---|')
    for (const a of list.sort((x, y) => y.chars - x.chars)) {
      const mech = a.mechanism.filter(m => m !== 'deconstruct').slice(0, 2).join('·')
      L.push(`| ${a.chars} | ${a.format} | ${a.domain} | ${a.output_artifact} → ${a.input_artifact.join('+') || '—'} | ${mech || '—'} | ${a.name} |`)
    }
    L.push('')
  }

  L.push('## 链路检查', '')
  const outs = new Set(assets.map(a => a.output_artifact))
  L.push('输出产物 → 有多少条提供：', '')
  for (const [k, v] of Object.entries(stats.byOutput).sort((a, b) => b[1] - a[1])) L.push(`- \`${k}\`：${v}`)
  L.push('')
  const missing = []
  for (const [out, ins] of Object.entries(INPUT_DEPS)) {
    for (const need of ins) {
      if (!outs.has(need) && !missing.includes(need)) missing.push(need)
    }
  }
  L.push(missing.length ? `**链路缺口**：有环节需要这些上游产物，但没有任何资产提供 → ${missing.join(', ')}` : '**链路完整**：所有阶段的输入都有对应产出。')
  L.push('')

  L.push('## 剔除', '')
  for (const r of rejected) L.push(`- ${r.file} — ${r.reason}${r.chars ? `（${r.chars} 字）` : ''}`)

  writeFileSync(path.join(outRoot, 'inventory.md'), L.join('\n'), 'utf-8')

  console.log(JSON.stringify(stats, null, 2))
  console.log(`\n输出：${outRoot}`)
}

main().catch(error => { console.error(error); process.exit(1) })
