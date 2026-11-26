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
