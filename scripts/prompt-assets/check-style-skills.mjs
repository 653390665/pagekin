import { readFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { inspectWritingSkillMarkdown } from '../../src/shared/writing-skills.ts'

const base = path.resolve('data/style-skills')
let bad = 0
for (const name of readdirSync(base)) {
  const file = path.join(base, name, 'SKILL.md')
  if (!existsSync(file)) continue
  const raw = readFileSync(file, 'utf-8')
  let result
  try {
    result = inspectWritingSkillMarkdown(raw)
  } catch (error) {
    console.log(`FAIL parse   ${name}: ${error.message}`)
    bad++
    continue
  }
  const kind = result.metadata.kind ?? '(undefined)'
  const status = result.compatible ? 'ok' : 'INCOMPATIBLE'
  console.log(`${status.padEnd(13)} ${name.padEnd(22)} kind=${kind.padEnd(10)} stage=${result.metadata.stage} bytes=${result.utf8Bytes} reasons=[${result.reasons.join(',')}]`)
  if (!result.compatible || result.metadata.kind !== 'style') bad++
}
console.log(bad === 0 ? '\nAll style skills are compatible and classified as style.' : `\n${bad} problem(s).`)
process.exit(bad === 0 ? 0 : 1)
