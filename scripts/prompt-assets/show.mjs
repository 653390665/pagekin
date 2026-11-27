import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const SRC = 'data/prompt-assets'
const index = new Map()
for (const dir of readdirSync(SRC).filter(n => statSync(path.join(SRC, n)).isDirectory())) {
  for (const file of readdirSync(path.join(SRC, dir))) {
    if (!file.endsWith('.md')) continue
    const raw = readFileSync(path.join(SRC, dir, file), 'utf8')
    const head = (raw.match(/^---\n([\s\S]*?)\n---/) ?? [])[1] ?? ''
    const pick = key => {
      const m = head.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'))
      return m ? m[1].trim().replace(/^"|"$/g, '') : ''
    }
    index.set(pick('name'), { dir, body: raw.split('---').slice(2).join('---').replace(/\r\n/g, '\n') })
  }
}

const [, , name, fromArg, toArg] = process.argv
const hit = index.get(name)
if (!hit) { console.error('MISS ' + name); process.exit(1) }
const lines = hit.body.split('\n')
const from = Number(fromArg ?? 0)
const to = Math.min(Number(toArg ?? lines.length), lines.length)
for (let i = from; i < to; i++) console.log(String(i).padStart(4) + '| ' + lines[i])
console.log(`--- total ${lines.length} lines, ${Buffer.byteLength(hit.body)}B`)
