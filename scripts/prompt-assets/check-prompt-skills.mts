/**
 * 校验 data/prompt-skills 下的每个 SKILL.md 能不能真的被 Pagekin 装进去。
 *
 * 用运行时同一个解析器 inspectWritingSkillMarkdown，加上注册流程自己的两道门槛：
 * 1. skill-registry.ts 里 name 必须匹配 ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$（不匹配就静默丢弃）
 * 2. 绑定校验 writing-skill-bindings.ts 的 skillId 白名单
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { inspectWritingSkillMarkdown } from '../../src/shared/writing-skills.ts'

const ROOT = 'data/prompt-skills'
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const SKILL_ID_PATTERN = /^(?:builtin|user|project):[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

function walk(dir, base = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? walk(path.join(dir, entry.name), `${base}${entry.name}/`)
    : [`${base}${entry.name}`])
}

const files = walk(ROOT).filter(f => f === 'SKILL.md' || f.endsWith('/SKILL.md'))
const rows = []
for (const rel of files) {
  const file = path.join(ROOT, rel)
  const raw = readFileSync(file, 'utf8')
  const inspection = inspectWritingSkillMarkdown(raw, undefined, path.basename(path.dirname(file)))
  rows.push({
    rel,
    bytes: Buffer.byteLength(raw),
    name: inspection.metadata.name,
    stage: inspection.metadata.stage,
    kind: inspection.metadata.kind,
    compatible: inspection.compatible,
    reasons: inspection.reasons,
    // 注册中心的白名单：不匹配就 return null，界面里看不到，也不报错。
    nameAccepted: NAME_PATTERN.test(inspection.metadata.name),
    // 绑定校验要求 skillId 里 name 部分也是 ASCII。
    bindable: SKILL_ID_PATTERN.test(`user:${inspection.metadata.name}`),
    tooLarge: Buffer.byteLength(raw) > 64 * 1024,
  })
}

const fail = rows.filter(r => !r.compatible || !r.nameAccepted || !r.bindable || r.tooLarge)
console.log(`检查 ${rows.length} 个 SKILL.md`)
if (fail.length === 0) {
  console.log('全部可安装、可绑定')
} else {
  console.log(`有问题的 ${fail.length} 个：`)
  for (const r of fail) {
    const why = []
    if (!r.nameAccepted) why.push('name 不匹配注册白名单（会被静默丢弃）')
    if (!r.bindable) why.push('skillId 不合法（绑定会被拒）')
    if (r.tooLarge) why.push(`超过 64KiB（${(r.bytes / 1024).toFixed(1)}KB）`)
    if (!r.compatible) why.push(`不兼容：${r.reasons.join(',')}`)
    console.log(`  ${r.rel}  name=${r.name}  ${why.join('；')}`)
  }
}

// 槽位统计
const bySlot = {}
for (const r of rows) {
  const parts = r.rel.split('/')
  const slot = parts[0] === 'individual' ? '(individual)' : parts.length >= 3 ? parts[1] : '(root)'
  bySlot[slot] = (bySlot[slot] ?? 0) + 1
}
console.log('\n按槽位分布：')
for (const [slot, count] of Object.entries(bySlot).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${slot.padEnd(16)} ${count}`)
}

// ── index.json 与磁盘是否对得上 ──
// 产品线（--line）是按 index.json 里的 skillIds 装的。账本和磁盘一旦对不上，
// 装整条线就会漏装或多装，所以这里逐项核对。
const index = JSON.parse(readFileSync(path.join(ROOT, 'index.json'), 'utf8'))
const onDisk = new Set(rows.map(r => r.rel.replace(/^individual\//, '').replace(/\/SKILL.md$/, '')))
const ledger = new Set([
  ...index.assets.map(a => a.skillId),
  ...index.variants.map(v => v.id),
].filter(Boolean))

const ledgerOnly = [...ledger].filter(id => !onDisk.has(id))
const diskOnly = [...onDisk].filter(id => !ledger.has(id))
const badLinePointers = index.lines.flatMap(line =>
  line.skillIds.filter(id => !ledger.has(id)).map(id => `${line.id} → ${id}`))
const dupes = rows.map(r => r.name).filter((name, i, all) => all.indexOf(name) !== i)

// 步骤表的每一步都必须指向账本里真实存在的资产或分支，否则 --steps 会显示一条不存在的流程。
const assetByName = new Map(index.assets.map(a => [a.name, a]))
const badSteps = index.lines.flatMap(line =>
  (line.steps ?? []).flatMap(step => {
    const entry = assetByName.get(step.asset)
    if (!entry) return [`${line.id} 第 ${step.step} 步引用了不存在的资产：${step.asset}`]
    if (entry.disposition === 'missing') return [`${line.id} 第 ${step.step} 步的资产没进账本`]
    const expected = entry.skillId ? 1 : (entry.variants?.length ?? 0)
    if (step.skillIds.length !== expected) {
      return [`${line.id} 第 ${step.step} 步的 skillIds 数量对不上（${step.skillIds.length} vs ${expected}）`]
    }
    return []
  }))

console.log('')
if (ledgerOnly.length) {
  console.log(`!! 账本里有、磁盘上没有 ${ledgerOnly.length} 个：`)
  ledgerOnly.forEach(id => console.log(`   ${id}`))
}
if (diskOnly.length) {
  console.log(`!! 磁盘上有、账本里没有 ${diskOnly.length} 个：`)
  diskOnly.forEach(id => console.log(`   ${id}`))
}
if (badLinePointers.length) {
  console.log(`!! 产品线引用了不存在的 Skill ${badLinePointers.length} 处：`)
  badLinePointers.forEach(item => console.log(`   ${item}`))
}
if (badSteps.length) {
  console.log(`!! 步骤表有 ${badSteps.length} 处对不上：`)
  badSteps.forEach(item => console.log(`   ${item}`))
}
if (dupes.length) {
  console.log(`!! 有 ${dupes.length} 个重名 Skill（注册时后一个会覆盖前一个）：`)
  dupes.forEach(name => console.log(`   ${name}`))
}
const linesWithSteps = index.lines.filter(line => line.steps?.length)
if (!ledgerOnly.length && !diskOnly.length && !badLinePointers.length && !badSteps.length && !dupes.length) {
  console.log(`账本与磁盘一致：${ledger.size} 个 Skill，${index.lines.length} 条产品线（${linesWithSteps.length} 条有步骤表，共 ${linesWithSteps.reduce((sum, line) => sum + line.steps.length, 0)} 步）`)
}
// 「几步 / 几格」——装进去用不上的那部分，这里能一眼看见。
if (linesWithSteps.length) {
  console.log('\n步数与格数：')
  for (const line of linesWithSteps) {
    // 挤：这一格里有多条 Skill，绑的时候只能挑一条。数量按 skill 数算，不按步骤数——
    // 乐乐乐是 1 步拆成 6 档语体，也是「一格多选」。
    const crowded = Object.entries(line.slots)
      .filter(([, names]) => names.length > 1)
      .map(([slot, names]) => `${slot}×${names.length}`)
    const note = crowded.length ? `（${crowded.join(' ')} 只能各挑一条）` : ''
    console.log(`  ${line.id.padEnd(16)} ${String(line.stepCount).padStart(2)} 步 → ${line.slotCount} 格${note}`)
  }
}

// ── applies_to 与注入点是否对得上 ──
// 声明了 applies_to 的 Skill，只会在列出的 purpose 上注入。写错一个字母就永远不注入，
// 而「没注入」在运行时不报错——所以在这里逐条核对，并把每格实际被几份 Skill 覆盖打出来。
const appliesToEntries = Object.entries(index.appliesTo ?? {})
if (appliesToEntries.length) {
  const knownPoints = new Set(Object.keys(index.injectionPoints ?? {}))
  const orphans = appliesToEntries.flatMap(([asset, value]) =>
    value.points.filter(point => !knownPoints.has(point)).map(point => `${asset} → ${point}`))
  if (orphans.length) {
    console.log(`\n!! applies_to 里有 ${orphans.length} 个未知注入点（这些 Skill 永远不会注入）：`)
    orphans.forEach(item => console.log(`   ${item}`))
  } else {
    console.log(`\napplies_to：${appliesToEntries.length} 条 Skill 声明了注入点，全部是已知 purpose`)
  }

  // 同一格、同一条线里，几条 Skill 的注入点互不重叠时，绑谁都只会在自己那一步生效。
  const byLine = new Map()
  for (const [asset, value] of appliesToEntries) {
    const entry = index.assets.find(a => a.name === asset)
    if (!entry?.line || !entry.stage) continue
    const key = `${entry.line} ${entry.stage}`
    const row = byLine.get(key) ?? []
    row.push({ asset, points: value.points })
    byLine.set(key, row)
  }
  for (const [key, row] of [...byLine.entries()].sort()) {
    if (row.length < 2) continue
    const seen = new Map()
    const overlaps = []
    for (const item of row) {
      for (const point of item.points) {
        if (seen.has(point)) overlaps.push(`${point}（${seen.get(point)} 与 ${item.asset}）`)
        else seen.set(point, item.asset)
      }
    }
    if (overlaps.length) {
      console.log(`  ${key}：${row.length} 条共享注入点 ${overlaps.length} 处重复`)
      overlaps.forEach(item => console.log(`     ${item}`))
    } else {
      console.log(`  ${key}：${row.length} 条各占不同注入点，绑一条只影响它自己那一步`)
    }
  }
}
