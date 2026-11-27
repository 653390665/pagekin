/**
 * 看一眼原始资产里到底写了什么（清洗后的正文，不含 frontmatter）。
 *
 *   node scripts/prompt-assets/show.mjs '沐殇专用克苏鲁章纲'
 *   node scripts/prompt-assets/show.mjs '沐殇专用克苏鲁章纲' 1200   只打印前 1200 字
 *   node scripts/prompt-assets/show.mjs --grep '绝不向任何人'
 *
 * 用于核对「生成物里这一段为什么没了 / 还在」这类问题，不发包、不写盘。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const SRC = 'data/prompt-assets'
const args = process.argv.slice(2)
const grepAt = args.indexOf('--grep')
const pattern = grepAt >= 0 ? new RegExp(args[grepAt + 1]) : null
const names = args.filter((arg, index) => index !== grepAt && index !== grepAt + 1 && !/^\d+$/.test(arg))
const limit = Number(args.find(arg => /^\d+$/.test(arg))) || Infinity

const bodies = new Map()
for (const dir of readdirSync(SRC).filter(name => statSync(path.join(SRC, name)).isDirectory())) {
  for (const file of readdirSync(path.join(SRC, dir))) {
    if (!file.endsWith('.md')) continue
    const raw = readFileSync(path.join(SRC, dir, file), 'utf8')
    const head = (raw.match(/^---\n([\s\S]*?)\n---/) ?? [])[1] ?? ''
    const name = (head.match(/^name:\s*"?(.*?)"?\s*$/m) ?? [])[1] ?? file.replace(/\.md$/, '')
    bodies.set(name, {
      dir,
      body: raw.split('---').slice(2).join('---').replace(/\r\n/g, '\n').trim(),
    })
  }
}

if (pattern) {
  for (const [name, { dir, body }] of bodies) {
    const hits = body.split('\n').filter(line => pattern.test(line))
    if (hits.length === 0) continue
    console.log(`\n### [${dir}] ${name}  ${hits.length} 行`)
    for (const line of hits) console.log(`   ${line.trim().slice(0, 200)}`)
  }
  process.exit(0)
}

for (const name of names) {
  const hit = bodies.get(name)
  if (!hit) { console.log(`MISS ${name}`); continue }
  console.log(`\n##### [${hit.dir}] ${name}  ${Buffer.byteLength(hit.body)}B`)
  console.log(hit.body.slice(0, limit))
}
