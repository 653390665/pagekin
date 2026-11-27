/**
 * 把 data/prompt-skills 里的一条（或一批）写作 Skill 装进 Pagekin 的全局 Skill 库。
 *
 * 用法：
 *   node scripts/prompt-assets/install-prompt-skills.mjs --list
 *   node scripts/prompt-assets/install-prompt-skills.mjs --stage planning
 *   node scripts/prompt-assets/install-prompt-skills.mjs --search 克苏鲁
 *   node scripts/prompt-assets/install-prompt-skills.mjs --id asset-ms-beats-beats-e09bd6-mode-main
 *   node scripts/prompt-assets/install-prompt-skills.mjs --all
 *   （任意组合，加 --dry 只打印目标路径）
 *
 * 安装目标：<应用数据根>/generations/<最新 generation>/skills/<skill-id>/SKILL.md
 *
 * 应用数据根按 Pagekin 自己的规则解析（AI_NOVEL_APP_DATA_HOME → %APPDATA%\ai-novel-writer-data），
 * 不硬编码用户路径。装完在「设定 → 写作 Skills」点刷新即可看到。
 *
 * 装多少条没有上限；限制的是「同时生效」——4 阶段 × 2 类型 = 8 格，一格一个。
 */
import { readFileSync, readdirSync, mkdirSync, cpSync, existsSync, writeFileSync } from 'node:fs'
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
const STAGE_LABEL = { planning: '规划', drafting: '起草', refinement: '润色', review: '审稿' }

if (args.includes('--list') || args.length === 0 || (args.length === 1 && dry)) {
  const byStage = {}
  for (const u of units) (byStage[u.meta.stage] ??= []).push(u)
  for (const stage of ['planning', 'drafting', 'refinement', 'review']) {
    const list = byStage[stage] ?? []
    console.log(`\n${stage}（${STAGE_LABEL[stage]}）  ${list.length} 条`)
    for (const u of list) {
      console.log(`  ${String((u.meta.bytes / 1024).toFixed(0)).padStart(3)}KB ${u.meta.kind.padEnd(8)} ${u.id.padEnd(42)} ${u.meta.displayName}`)
    }
  }
  console.log(`\n共 ${units.length} 条。用 --stage / --search / --id / --all 选择要装的。`)
  console.log('示例：node scripts/prompt-assets/install-prompt-skills.mjs --search 克苏鲁 --dry')
  process.exit(0)
}

const picks = []
const stage = flag('--stage')
const search = flag('--search')
const id = flag('--id')
if (args.includes('--all')) picks.push(...units)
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
  console.error('没有匹配的 Skill。用 --list 看有哪些。')
  process.exit(1)
}

const target = generationsRoot()
console.log(`目标：${target.skills}`)
console.log(`generation：${target.generation}`)
console.log(`选中 ${unique.length} 条`)

if (!dry) mkdirSync(target.skills, { recursive: true })

for (const unit of unique) {
  // 目录名就是 Skill id：注册中心取 frontmatter 的 name，两者保持一致。
  const dirName = unit.meta.name || unit.id
  if (dry) {
    console.log(`  [dry] ${unit.id} → ${dirName}/SKILL.md`)
    continue
  }
  const dest = path.join(target.skills, dirName)
  mkdirSync(dest, { recursive: true })
  cpSync(unit.file, path.join(dest, 'SKILL.md'))
  console.log(`  ${unit.id} → ${dirName}/SKILL.md`)
}

if (!dry) {
  writeFileSync(path.join(SKILLS, 'installed.json'), JSON.stringify({
    installedAt: new Date().toISOString(),
    generation: target.generation,
    units: unique.map(u => ({ id: u.id, name: u.meta.name, stage: u.meta.stage, kind: u.meta.kind })),
  }, null, 2), 'utf8')
  console.log('\n装好了。在 Pagekin「设定 → 写作 Skills → 本机 Skill」点刷新。')
  console.log('然后按阶段绑定：每格一个，共 4 阶段 × 2 类型 = 8 格。')
}
