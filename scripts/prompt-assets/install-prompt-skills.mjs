/**
 * 把 data/prompt-skills 里的一套（或一格）装进 Pagekin 的全局写作 Skill 库。
 *
 * 用法：
 *   node scripts/prompt-assets/install-prompt-skills.mjs --list
 *   node scripts/prompt-assets/install-prompt-skills.mjs --system xfj-zh-long
 *   node scripts/prompt-assets/install-prompt-skills.mjs --slot xfj-zh-long/drafting
 *   node scripts/prompt-assets/install-prompt-skills.mjs --individual asset-xfj-prose-prose
 *   node scripts/prompt-assets/install-prompt-skills.mjs --system xfj-zh-long --dry
 *
 * 安装目标：<应用数据根>/generations/<最新 generation>/skills/<skill-id>/SKILL.md
 *
 * 应用数据根按 Pagekin 自己的规则解析（AI_NOVEL_APP_DATA_HOME → %APPDATA%\ai-novel-writer-data），
 * 不硬编码用户路径。装完在「设定 → 写作 Skills」里点刷新即可看到。
 */
import { readFileSync, readdirSync, mkdirSync, cpSync, existsSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SKILLS = 'data/prompt-skills'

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
  // 用最新的一个：迁移后的数据都在最新 generation 下。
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
  return { name: pick('name'), displayName: pick('display_name'), stage: pick('stage'), kind: pick('kind'), bytes: Buffer.byteLength(raw) }
}

/** 列出可装的单元：每套的每个槽位，加上每个 individual。 */
function listUnits() {
  const units = []
  for (const entry of readdirSync(SKILLS, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    if (entry.name === 'individual') {
      for (const sub of readdirSync(path.join(SKILLS, 'individual'), { withFileTypes: true })) {
        if (!sub.isDirectory()) continue
        const file = path.join(SKILLS, 'individual', sub.name, 'SKILL.md')
        if (!existsSync(file)) continue
        const meta = readFront(file)
        units.push({ kind: 'individual', id: sub.name, rel: `individual/${sub.name}`, meta })
      }
      continue
    }
    for (const slot of readdirSync(path.join(SKILLS, entry.name), { withFileTypes: true })) {
      if (!slot.isDirectory()) continue
      const file = path.join(SKILLS, entry.name, slot.name, 'SKILL.md')
      if (!existsSync(file)) continue
      units.push({ kind: 'slot', id: `${entry.name}/${slot.name}`, rel: `${entry.name}/${slot.name}`, meta: readFront(file) })
    }
  }
  return units
}

const args = process.argv.slice(2)
const dry = args.includes('--dry')
const flag = name => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

const units = listUnits()

if (args.includes('--list') || args.length === 0) {
  const systems = {}
  for (const u of units) {
    if (u.kind !== 'slot') continue
    const [system, slot] = u.id.split('/')
    ;(systems[system] ??= []).push(`${slot}(${u.meta.stage}/${u.meta.kind}, ${(u.meta.bytes / 1024).toFixed(0)}KB)`)
  }
  console.log('可装的成套槽位：')
  for (const [system, slots] of Object.entries(systems)) {
    console.log(`  ${system.padEnd(20)} ${slots.join('  ')}`)
  }
  console.log(`\n单条资产 ${units.filter(u => u.kind === 'individual').length} 个，用 --individual <id> 装。`)
  console.log('示例：node scripts/prompt-assets/install-prompt-skills.mjs --system xfj-zh-long')
  process.exit(0)
}

const picks = []
const systemId = flag('--system')
const slotId = flag('--slot')
const individualId = flag('--individual')
if (systemId) picks.push(...units.filter(u => u.kind === 'slot' && u.id.startsWith(`${systemId}/`)))
if (slotId) picks.push(...units.filter(u => u.kind === 'slot' && u.id === slotId))
if (individualId) picks.push(...units.filter(u => u.kind === 'individual' && u.id === individualId))

if (picks.length === 0) {
  console.error('没有匹配的单元。用 --list 看可装项。')
  process.exit(1)
}

const target = generationsRoot()
console.log(`目标：${target.skills}`)
console.log(`generation：${target.generation}`)

if (!dry) mkdirSync(target.skills, { recursive: true })

const report = []
for (const unit of picks) {
  // 目录名就是 Skill id：注册中心取的就是 frontmatter 的 name，两者保持一致最好维护。
  const dirName = unit.meta.name || unit.id.replace(/[\\/]/g, '-')
  const dest = path.join(target.skills, dirName)
  if (dry) {
    report.push(`[dry] ${unit.id} → ${dirName}/SKILL.md`)
    continue
  }
  mkdirSync(dest, { recursive: true })
  cpSync(path.join(SKILLS, unit.rel, 'SKILL.md'), path.join(dest, 'SKILL.md'))
  report.push(`${unit.id} → ${dirName}/SKILL.md`)
}

for (const line of report) console.log('  ' + line)

if (!dry) {
  const manifest = {
    installedAt: new Date().toISOString(),
    generation: target.generation,
    units: picks.map(u => ({ id: u.id, name: u.meta.name, stage: u.meta.stage, kind: u.meta.kind })),
  }
  writeFileSync(path.join(SKILLS, 'installed.json'), JSON.stringify(manifest, null, 2), 'utf8')
  console.log('\n装好了。在 Pagekin「设定 → 写作 Skills → 本机 Skill」里点刷新，然后按阶段绑定。')
  console.log('提醒：同一阶段同一类型只能绑一个（4 阶段 × 2 类型 = 8 格）。')
}
