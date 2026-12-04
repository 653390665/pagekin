/**
 * 核对 `docs/从0写到成稿-配置清单.md` 里的数字是否还对。
 *
 * 这份文档的价值全在「绑哪一份、多大、会不会撞上限」这三件事上。
 * 手写数字会随装配变化而失真，而失真的配置文档比没有更危险——
 * 读者会照着绑一份 53KB 的提示词进只有 20KB 余量的那一步。
 *
 * 校验三件事：
 *   1. 文档里成对出现的「Skill 名 + N.NKB」与磁盘一致
 *   2. 文档提到的 Skill 名都真实存在
 *   3. 「有 7 个注入点没有候选」这条仍然成立
 *
 * 走退出码：任一不通过就 exit 1，接进 CI 才有意义。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const DOC = 'docs/从0写到成稿-配置清单.md'
const INDIVIDUAL = 'data/prompt-skills/individual'
const INDEX = 'data/prompt-skills/index.json'
const INSTALLED = 'data/prompt-skills/installed.json'

const failures = []

if (!existsSync(DOC)) {
  console.error(`找不到 ${DOC}`)
  process.exit(1)
}
const doc = readFileSync(DOC, 'utf8')

/** 显示名 / id → 体积。同名多份（拆分变体）时保留全部。 */
const byName = new Map()
for (const id of readdirSync(INDIVIDUAL)) {
  const file = path.join(INDIVIDUAL, id, 'SKILL.md')
  if (!existsSync(file)) continue
  const raw = readFileSync(file, 'utf8')
  const frontmatter = raw.split('---')[1] ?? ''
  const name = (frontmatter.match(/^display_name:\s*(.*)$/m) ?? [])[1]
  const kb = statSync(file).size / 1024
  if (name) {
    const list = byName.get(name) ?? []
    list.push({ id, kb })
    byName.set(name, list)
  }
}

// 1. 「名字 + 体积」配对
const rowRe = /\|\s*([^|]{3,80}?)\s*\|\s*(?:`[^`]+`\s*\|\s*)?([0-9]+\.[0-9])KB\s*\|/g
let checked = 0
for (const match of doc.matchAll(rowRe)) {
  const label = match[1].trim().replace(/（`?-?[a-z0-9]+`?）$/, '').trim()
  const kb = Number(match[2])
  const candidates = [...byName.entries()]
    .filter(([name]) => name.includes(label) || label.includes(name))
    .flatMap(([, list]) => list)
  if (!candidates.length) continue
  checked += 1
  if (!candidates.some(entry => Math.abs(entry.kb - kb) < 0.06)) {
    failures.push(`${label}：文档写 ${kb}KB，实际 ${candidates.map(entry => entry.kb.toFixed(1)).join(' / ')}KB`)
  }
}

// 2. 文档里提到的 Skill 名是否存在
let mentioned = 0
for (const match of doc.matchAll(/【[^】]+】[^\s|`、，。*]/g)) {
  const name = match[0].replace(/[（(].*$/, '').trim()
  if (name.length < 6) continue
  mentioned += 1
  if (![...byName.keys()].some(known => known.startsWith(name) || name.startsWith(known))) {
    failures.push(`文档提到「${match[0]}」，但库里没有`)
  }
}

// 3. 「没有候选的注入点」这条结论是否仍然成立
const index = JSON.parse(readFileSync(INDEX, 'utf8'))
const installed = new Set(JSON.parse(readFileSync(INSTALLED, 'utf8')).units.map(unit => unit.id))
const candidatesOf = point => {
  let count = 0
  for (const asset of index.assets) {
    // 退役的不算候选：它们标了 retired，界面默认不列。
    // 把它们算进来会让「文档说这格没有候选」变成假失败。
    if (asset.retired) continue
    const ids = asset.skillId ? [asset.skillId] : []
    for (const variant of asset.variants ?? []) ids.push(variant)
    /*
     * 只认账本里明确写了这一点的资产。
     *
     * 以前这里有个「账本没有 → 回退成同 stage 全部注入点」的兜底，
     * 那是为了模拟旧的兜底语义。现在不再兜底：没声明就是不在任何格生效
     * （退役的和被拆分取代的都属于这一类），所以回退逻辑必须去掉，
     * 否则会把「这一格没有候选」的结论算成有。
     */
    const points = index.appliesTo[asset.name]?.points
    if (!points?.includes(point)) continue
    count += ids.filter(id => installed.has(id)).length
  }
  return count
}
const EMPTY = [
  // generate-global-config 已有自写方法档（global-config-causal-chain），
  // 不再算空注入点。它的 -replacement 共用同一份声明，也不空。
  'generate-global-guidance-replacement',
  'character-architecture-manifest', 'import-inference', 'import-chapter-blueprints',
  // generate-field 也不算空了：主角卡现在声明 generate-field-protagonist-profile，
  // 而粗粒度 generate-field 按前缀能命中它（以及在它之下的其它字段格）。
]
for (const point of EMPTY) {
  const count = candidatesOf(point)
  if (count !== 0) failures.push(`文档说 ${point} 没有候选，实际有 ${count} 份`)
}

console.log(`核对 ${checked} 条「名字 + 体积」配对、${mentioned} 个 Skill 名、${EMPTY.length} 个空注入点`)
if (failures.length) {
  console.error(`\n!! ${failures.length} 处对不上：`)
  for (const failure of failures) console.error(`   ${failure}`)
  process.exitCode = 1
} else {
  console.log('全部一致')
}
