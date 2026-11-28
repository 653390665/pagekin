/**
 * 把 data/prompt-skills 里的一条（或一批）写作 Skill 装进 Pagekin 的全局 Skill 库。
 *
 * 用法：
 *   node scripts/prompt-assets/install-prompt-skills.mjs --list
 *   node scripts/prompt-assets/install-prompt-skills.mjs --lines                列出产品线
 *   node scripts/prompt-assets/install-prompt-skills.mjs --line xfj-long        装一整条线
 *   node scripts/prompt-assets/install-prompt-skills.mjs --stage planning        装一个阶段的
 *   node scripts/prompt-assets/install-prompt-skills.mjs --search 克苏鲁         按名字搜
 *   node scripts/prompt-assets/install-prompt-skills.mjs --id <skill-id>
 *   node scripts/prompt-assets/install-prompt-skills.mjs --all                  全装
 *   （任意组合，加 --dry 只打印目标路径）
 *
 * 安装目标：<应用数据根>/generations/<最新 generation>/skills/<skill-id>/SKILL.md
 *
 * 应用数据根按 Pagekin 自己的规则解析（AI_NOVEL_APP_DATA_HOME → %APPDATA%\ai-novel-writer-data），
 * 不硬编码用户路径。装完在「设定 → 写作 Skills」点刷新即可看到。
 *
 * 装多少条没有上限；限制的是「同时生效」——4 阶段 × 2 类型 = 8 格，一格一个。
 * 所以一条线装进去后，同格的那几条要自己挑一条绑。
 */
import { readFileSync, readdirSync, mkdirSync, existsSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const SKILLS = 'data/prompt-skills'
const INDIVIDUAL = path.join(SKILLS, 'individual')

function appDataRoot() {
  const explicit = process.env.AI_NOVEL_APP_DATA_HOME?.trim()
  if (explicit) return path.resolve(explicit)
  const appData = process.env.APPDATA?.trim()
  if (!appData) throw new Error('APPDATA 不可用，请设置 AI_NOVEL_APP_DATA_HOME')
  return path.join(appData, 'ai-novel-writer-data')
}

function generationsRoot() {
  const root = path.join(appDataRoot(), 'generations')
  if (!existsSync(root)) throw new Error(`找不到 generations 目录：${root}\n先启动一次 Pagekin，它会创建全局数据根。`)
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.endsWith('.staging'))
    .map(entry => entry.name)
    .sort()
  const latest = dirs.at(-1)
  if (!latest) throw new Error(`generations 目录为空：${root}`)
  return { generation: latest, skills: path.join(root, latest, 'skills') }
}

function readFront(file) {
  const raw = readFileSync(file, 'utf8')
  const head = (raw.match(/^---\n([\s\S]*?)\n---/) ?? [])[1] ?? ''
  const pick = key => {
    const m = head.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'))
    return m ? m[1].trim().replace(/^"|"$/g, '') : ''
  }
  return {
    name: pick('name'),
    displayName: pick('display_name'),
    stage: pick('stage'),
    kind: pick('kind'),
    sourceAsset: pick('source_asset').replace(/^"|"$/g, ''),
    line: pick('line').replace(/^"|"$/g, ''),
    advisory: pick('bind_recommendation') === 'advisory',
    bytes: Buffer.byteLength(raw),
  }
}

function listUnits() {
  if (!existsSync(INDIVIDUAL)) throw new Error('还没有生成产物，先运行 build-skills.mjs')
  const units = []
  for (const entry of readdirSync(INDIVIDUAL, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = path.join(INDIVIDUAL, entry.name, 'SKILL.md')
    if (!existsSync(file)) continue
    units.push({ id: entry.name, file, meta: readFront(file) })
  }
  return units.sort((a, b) => a.id.localeCompare(b.id))
}

const args = process.argv.slice(2)
const dry = args.includes('--dry')
const flag = name => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

const units = listUnits()
const index = JSON.parse(readFileSync(path.join(SKILLS, 'index.json'), 'utf8'))
const STAGE_LABEL = { planning: '规划', drafting: '起草', refinement: '润色', review: '审稿' }
const byId = new Map(units.map(unit => [unit.id, unit]))

if (args.includes('--lines')) {
  console.log('产品线（--line <id> 一次装齐）：\n')
  for (const line of index.lines) {
    const missingFromLine = line.assetCount - line.skillCount
    const note = missingFromLine > 0 ? `（另有 ${missingFromLine} 条由字段生成承担，不进 Skill）` : ''
    console.log(`${line.id.padEnd(16)} ${String(line.skillCount).padStart(2)} 份  ${line.label}${note}`)
    const slots = Object.entries(line.slots)
      .map(([slot, names]) => `${slot}×${names.length}`)
      .join('  ')
    console.log(`${''.padEnd(16)}      ${slots}`)
    if (line.stepCount) {
      console.log(`${''.padEnd(16)}      ${line.stepCount} 步流程，但只落在 ${line.slotCount} 格（${line.exclusiveBindable} 格唯一，其余每格要挑一条）`)
    }
    if (line.mutexSlots.length) {
      console.log(`${''.padEnd(16)}      互斥：${line.mutexSlots.join(', ')}（同一格只能挑一条绑）`)
    }
    if (line.sibling) {
      const sibling = index.lines.find(l => l.id === line.sibling)
      console.log(`${''.padEnd(16)}      兄弟线：${sibling?.label ?? line.sibling}`)
    }
    if (line.missing.length) console.log(`${''.padEnd(16)}      !! 缺：${line.missing.join('、')}`)
    console.log('')
  }
  console.log('看某条线的完整步骤：--line <id> --steps')
  process.exit(0)
}

// 一条线的逐步顺序：原作者教程里的第几步、什么时候用、落在哪一格。
if (flag('--line') && args.includes('--steps')) {
  const line = index.lines.find(l => l.id === flag('--line'))
  if (!line) { console.error(`没有这条产品线：${flag('--line')}`); process.exit(1) }
  console.log(`${line.id}  ${line.label}`)
  if (!line.steps) {
    console.log('这条线是平铺的单点工具，没有先后顺序。')
    process.exit(0)
  }
  console.log(`\n${line.stepCount} 步流程；Pagekin 只有 4 阶段 × 2 类型 = 8 格，这条线落在 ${line.slotCount} 格。\n`)
  for (const step of line.steps) {
    const slot = step.slots.length ? step.slots.join(', ') : `（${step.disposition}，不进 Skill）`
    console.log(`${String(step.step).padStart(2)}. ${step.use.padEnd(26)} ${slot}`)
    console.log(`    ${step.asset}`)
    if (step.note) console.log(`    ${step.note}`)
  }
  const bySlot = {}
  for (const step of line.steps) for (const slot of step.slots) (bySlot[slot] ??= []).push(step.step)
  console.log('')
  for (const [slot, stepNumbers] of Object.entries(bySlot)) {
    const picks = stepNumbers.length > 1
      ? `${stepNumbers.length} 步挤在这一格（${stepNumbers.join('、')}）——只能绑一条，其余是备选`
      : `只有第 ${stepNumbers[0]} 步，绑上即可`
    console.log(`  ${slot.padEnd(20)} ${picks}`)
  }
  process.exit(0)
}

if (args.includes('--list') || args.length === 0 || (args.length === 1 && dry)) {
  const byStage = {}
  for (const u of units) (byStage[u.meta.stage] ??= []).push(u)
  for (const stage of ['planning', 'drafting', 'refinement', 'review']) {
    const list = byStage[stage] ?? []
    console.log(`\n${stage}（${STAGE_LABEL[stage]}）  ${list.length} 条`)
    for (const u of list) {
      const mark = u.meta.advisory ? ' ⚠临时绑' : ''
      console.log(`  ${String((u.meta.bytes / 1024).toFixed(0)).padStart(3)}KB ${u.meta.kind.padEnd(8)} ${u.id.padEnd(42)} ${u.meta.displayName}${mark}`)
    }
  }
  console.log(`\n共 ${units.length} 条。用 --lines / --line / --stage / --search / --id / --all 选择。`)
  console.log('示例：node scripts/prompt-assets/install-prompt-skills.mjs --line xfj-long --dry')
  process.exit(0)
}

const picks = []
const lineId = flag('--line')
const stage = flag('--stage')
const search = flag('--search')
const id = flag('--id')

if (args.includes('--all')) picks.push(...units)
if (lineId) {
  const line = index.lines.find(l => l.id === lineId)
  if (!line) {
    console.error(`没有这条产品线：${lineId}\n用 --lines 看有哪些。`)
    process.exit(1)
  }
  picks.push(...line.skillIds.map(skillId => byId.get(skillId)).filter(Boolean))
}
if (stage) picks.push(...units.filter(u => u.meta.stage === stage))
if (id) {
  const hit = units.filter(u => u.id === id)
  if (hit.length === 0) { console.error(`没有这个 id：${id}`); process.exit(1) }
  picks.push(...hit)
}
if (search) {
  const q = search.toLowerCase()
  picks.push(...units.filter(u =>
    u.id.toLowerCase().includes(q)
    || u.meta.displayName.toLowerCase().includes(q)
    || u.meta.sourceAsset.toLowerCase().includes(q)))
}

const unique = [...new Map(picks.map(u => [u.id, u])).values()]
if (unique.length === 0) {
  console.error('没有匹配的 Skill。用 --list 或 --lines 看有哪些。')
  process.exit(1)
}

// 同一格里有多条时要提醒：装得下，但绑的时候只能挑一条。
const slotCount = {}
for (const unit of unique) (slotCount[`${unit.meta.stage}/${unit.meta.kind}`] ??= []).push(unit)

const target = generationsRoot()
console.log(`目标：${target.skills}`)
console.log(`generation：${target.generation}`)
console.log(`选中 ${unique.length} 条`)

if (!dry) mkdirSync(target.skills, { recursive: true })

// Windows 上 cpSync 往 APPDATA 下写会偶发 ESRCH（目录刚建好就报「找不到路径」，
// 同一路径紧接着 writeFileSync 却成功）。这里用读+写，稳且没有元数据要保留。
for (const unit of unique) {
  // 目录名就是 Skill id：注册中心取 frontmatter 的 name，两者保持一致。
  const dirName = unit.meta.name || unit.id
  if (dry) {
    console.log(`  [dry] ${unit.id} → ${dirName}/SKILL.md`)
    continue
  }
  const dest = path.join(target.skills, dirName)
  mkdirSync(dest, { recursive: true })
  writeFileSync(path.join(dest, 'SKILL.md'), readFileSync(unit.file))
  console.log(`  ${unit.id} → ${dirName}/SKILL.md`)
}

const advisory = unique.filter(u => u.meta.advisory)
if (advisory.length) {
  console.log('\n⚠ 这几条产出的是分析报告，绑死会污染该阶段的输出合同：')
  for (const unit of advisory) console.log(`  ${unit.meta.displayName}`)
  console.log('  用法：临时绑 → 跑一次 → 解绑；或把跑出来的报告粘进知识库（正文页「粘贴文本」）。')
}

const mutexLines = index.slotMutex.filter(m => unique.some(u => u.meta.line === m.line))
if (mutexLines.length) {
  console.log('\n⚠ 同一格里互斥的：')
  for (const entry of mutexLines) {
    console.log(`  ${entry.slot}：${entry.options.join('  /  ')}`)
    console.log(`    ${entry.reason}`)
  }
}

const crowded = Object.entries(slotCount)
  .filter(([, list]) => list.length > 1)
  .map(([slot, list]) => `${slot} 有 ${list.length} 条`)
if (crowded.length) {
  console.log(`\n提醒：${crowded.join('；')}。装进去了，但每格只能绑一条。`)
}

if (!dry) {
  writeFileSync(path.join(SKILLS, 'installed.json'), JSON.stringify({
    installedAt: new Date().toISOString(),
    generation: target.generation,
    line: lineId ?? null,
    units: unique.map(u => ({ id: u.id, name: u.meta.name, stage: u.meta.stage, kind: u.meta.kind, line: u.meta.line })),
  }, null, 2), 'utf8')
  console.log('\n装好了。在 Pagekin「设定 → 写作 Skills → 本机 Skill」点刷新。')
  console.log('然后按阶段绑定：每格一个，共 4 阶段 × 2 类型 = 8 格。')
}
