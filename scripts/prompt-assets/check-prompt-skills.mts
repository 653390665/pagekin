/**
 * 校验 data/prompt-skills 下的每个 SKILL.md 能不能真的被 Pagekin 装进去。
 *
 * 用运行时同一个解析器 inspectWritingSkillMarkdown，加上注册流程自己的两道门槛：
 * 1. skill-registry.ts 里 name 必须匹配 ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$（不匹配就静默丢弃）
 * 2. 绑定校验 writing-skill-bindings.ts 的 skillId 白名单
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { inspectWritingSkillMarkdown, WRITING_SKILL_PURPOSES } from '../../src/shared/writing-skills.ts'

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
    appliesTo: inspection.metadata.appliesTo,
    supersededBy: inspection.metadata.supersededBy,
    format: inspection.metadata.format,
    domain: inspection.metadata.domain,
    styles: inspection.metadata.styles,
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

/**
 * 所有会让本脚本以非零退出的问题。
 *
 * 这个脚本以前**从不**设置退出码，所以 `exit 0` 什么也证明不了：上面那些「!!」就算打出来，
 * CI 与提交前检查也照样通过。现在统一收进一张表，末尾按它决定退出码。
 */
const failures = []
for (const r of fail) failures.push(`${r.rel}：不可安装/不可绑定`)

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
// 自写风格档也生成 SKILL.md 并装进应用，所以账本必须把它们算进来。
const ledgerIds = [
  ...index.assets.map(a => a.skillId),
  ...index.variants.map(v => v.id),
  ...(index.styleSkills ?? []).map(s => s.skillId),
].filter(Boolean)
const ledger = new Set(ledgerIds)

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
  failures.push(`账本里有、磁盘上没有 ${ledgerOnly.length} 个`)
}
if (diskOnly.length) {
  console.log(`!! 磁盘上有、账本里没有 ${diskOnly.length} 个：`)
  diskOnly.forEach(id => console.log(`   ${id}`))
  failures.push(`磁盘上有、账本里没有 ${diskOnly.length} 个`)
}
if (badLinePointers.length) {
  console.log(`!! 产品线引用了不存在的 Skill ${badLinePointers.length} 处：`)
  badLinePointers.forEach(item => console.log(`   ${item}`))
  failures.push(`产品线引用了不存在的 Skill ${badLinePointers.length} 处`)
}
if (badSteps.length) {
  console.log(`!! 步骤表有 ${badSteps.length} 处对不上：`)
  badSteps.forEach(item => console.log(`   ${item}`))
  failures.push(`步骤表有 ${badSteps.length} 处对不上`)
}
if (dupes.length) {
  console.log(`!! 有 ${dupes.length} 个重名 Skill（注册时后一个会覆盖前一个）：`)
  dupes.forEach(name => console.log(`   ${name}`))
  failures.push(`有 ${dupes.length} 个重名 Skill`)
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

// ── 分类表：产品线内 / 父本 / 散件必须恰好覆盖全部文件 ──
// 少了就是「装了但作者永远发现不了」，多了就是「指向不存在的文件」。
{
  const parents = index.parents ?? []
  const loose = index.loose ?? []
  const covered = new Set([
    ...[...ledger].filter(id => index.lines.some(line => line.skillIds.includes(id))),
    ...parents.map(p => p.skillId),
    ...loose.map(l => l.skillId),
  ])
  const uncovered = [...ledger].filter(id => !covered.has(id))
  const unknown = [...covered].filter(id => !ledger.has(id))

  console.log('\n分类覆盖：')
  console.log(`  产品线内 ${index.classification?.inLines ?? '?'}｜父本 ${parents.length}｜散件 ${loose.length}｜合计 ${covered.size}`)

  if (uncovered.length) {
    console.log(`!! 有 ${uncovered.length} 份既不在产品线、也不是父本、也没登记为散件：`)
    uncovered.forEach(id => console.log(`   ${id}`))
    failures.push(`有 ${uncovered.length} 份 Skill 没登记分类`)
  }
  if (unknown.length) {
    console.log(`!! 分类表里指向了 ${unknown.length} 个不存在的 Skill：`)
    unknown.forEach(id => console.log(`   ${id}`))
    failures.push(`分类表指向 ${unknown.length} 个不存在的 Skill`)
  }
  // 散件里混进产品线成员，说明「--line 装不到的」这个前提不成立了。
  const misclassified = loose.filter(entry =>
    index.lines.some(line => line.skillIds.includes(entry.skillId)))
  if (misclassified.length) {
    console.log(`!! 有 ${misclassified.length} 份被同时标成散件与产品线成员：`)
    misclassified.forEach(entry => console.log(`   ${entry.skillId}`))
    failures.push(`有 ${misclassified.length} 份散件同时属于产品线`)
  }
  // 父本的分支必须都在，否则「已拆分」这个说法是假的。
  const parentsMissingVariants = parents.flatMap(entry =>
    entry.variants.filter(id => !ledger.has(id)).map(id => `${entry.skillId} → ${id}`))
  if (parentsMissingVariants.length) {
    console.log(`!! 有 ${parentsMissingVariants.length} 个父本分支不在账本里：`)
    parentsMissingVariants.forEach(item => console.log(`   ${item}`))
    failures.push(`有 ${parentsMissingVariants.length} 个父本分支不在账本里`)
  }
  if (!failures.length) {
    console.log('  三者恰好覆盖全部文件，没有孤儿')
  }
}

// ── 文件里的 frontmatter 必须与 index.json 一致 ──
// 上面那些检查读的是 index.json；手改一份 SKILL.md、或 build 之后又改过文件，
// 账本仍然「通过」而文件已经不对了。这里逐份比对，抓的是「账本与文件脱节」。
{
  const ledgerOf = (id) => {
    const asset = index.assets.find(a => a.skillId === id)
    const variant = index.variants.find(v => v.id === id)
    const styleSkill = (index.styleSkills ?? []).find(s => s.skillId === id)
    return { asset, variant, styleSkill }
  }
  const drifted = []
  for (const row of rows) {
    if (!row.rel.startsWith('individual/')) continue
    const id = row.rel.replace(/^individual\//, '').replace(/\/SKILL\.md$/, '')
    const { asset, variant, styleSkill } = ledgerOf(id)
    const entry = asset ?? variant ?? styleSkill
    if (!entry) continue // 孤儿由上面的分类检查负责

    if (row.stage !== entry.stage) drifted.push(`${id}：文件 stage=${row.stage}，账本=${entry.stage}`)
    if (row.kind !== entry.kind) drifted.push(`${id}：文件 kind=${row.kind}，账本=${entry.kind}`)

    const ledgerAppliesTo = entry.appliesTo
    const fileAppliesTo = row.appliesTo
    if (JSON.stringify(ledgerAppliesTo ?? null) !== JSON.stringify(fileAppliesTo ?? null)) {
      drifted.push(`${id}：文件 applies_to=${JSON.stringify(fileAppliesTo ?? null)}，账本=${JSON.stringify(ledgerAppliesTo ?? null)}`)
    }

    if (asset?.variants?.length && !row.supersededBy) drifted.push(`${id}：父本没写 superseded_by`)
  }
  if (drifted.length) {
    console.log(`\n!! 有 ${drifted.length} 处文件与 index.json 不一致（改过文件但没重新 build？）：`)
    drifted.forEach(item => console.log(`   ${item}`))
    failures.push(`有 ${drifted.length} 处文件与账本不一致`)
  } else {
    console.log(`\n账本对齐：${rows.length} 份文件的 stage/kind/applies_to 与 index.json 一致`)
  }
}

// ── 四轴标签：写了就要能解析回来 ──
// 标签只用来展示，但写错（例如 `format: Long`、`styles: tomato` 没加方括号）
// 会静默变成「没有标签」，设置页就什么都不显示。这里逐份核对「文件中写了 / 解析出来了」。
{
  const drifted = []
  for (const row of rows) {
    if (!row.rel.startsWith('individual/')) continue
    const id = row.rel.replace(/^individual\//, '').replace(/\/SKILL\.md$/, '')
    const raw = readFileSync(path.join(ROOT, row.rel), 'utf8')
    const head = raw.split('\n---')[0]
    const declared = (key) => new RegExp(`^${key}:`, 'm').test(head)

    if (declared('format') && !row.format) drifted.push(`${id}：写了 format 但解析不出来`)
    if (declared('domain') && !row.domain) drifted.push(`${id}：写了 domain 但解析不出来`)
    if (declared('styles') && !row.styles?.length) drifted.push(`${id}：写了 styles 但解析不出来`)
  }
  if (drifted.length) {
    console.log(`\n!! 有 ${drifted.length} 处四轴标签写了但解析不出来（设置页不会显示）：`)
    drifted.forEach(item => console.log(`   ${item}`))
    failures.push(`有 ${drifted.length} 处四轴标签无法解析`)
  } else {
    const tagged = rows.filter(r => r.format || r.domain || r.styles?.length).length
    console.log(`\n四轴标签：${tagged} 份带标签，全部可解析`)
  }
}

// ── 标签要有第二来源，不能只靠一份自己声明的元数据 ──
//
// 这四轴本来是从正文推断出来的，而「正文提到某个词」和「这份文件是那个题材」
// 是两件事：天马-通用章节大纲 的正文写着「例如：…克苏鲁神话…」，它就被标成了
// cthulhu；风华的小说起名器正文里一次都没提克苏鲁，也标了 cthulhu。
//
// 元数据、目录名、inventory 三者同源，互相"对得上"不构成校验。
// 唯一独立于元数据的证据是正文本身，所以这里只检查一种情况：
// **标了某题材，但正文里该题材的核心词一次都没出现**。这种标签一定是错的。
{
  const DOMAIN_CUES: Record<string, readonly string[]> = {
    cthulhu: ['克苏鲁', '旧日支配者', '理智值', 'san值'],
    pokemon: ['宝可梦', '训练家', '道馆'],
    // 老福特 = Lofter，同人二创。不能只认「乙女」「攻略对象」——
    // 这条线上还有耽美、观影体、爽文同人，共同的词是「老福特」「同人」「ooc」。
    otome: ['乙女', '攻略对象', '好感度', '老福特', '同人', 'ooc', '耽美', '观影'],
    anime: ['二次元', '动漫'],
  }
  const unsupported: string[] = []
  for (const row of rows) {
    if (!row.domain || row.domain === '通用') continue
    const cues = DOMAIN_CUES[row.domain]
    if (!cues) continue
    const raw = readFileSync(path.join(ROOT, row.rel), 'utf8')
    const body = raw.split(/\n---\n/).slice(1).join('\n---\n')
    const hits = cues.reduce((sum, cue) => sum + body.split(cue).length - 1, 0)
    if (hits === 0) unsupported.push(`${row.rel}  domain=${row.domain}，但正文里 ${cues.join(' / ')} 一次都没出现`)
  }
  if (unsupported.length) {
    console.log(`\n!! 有 ${unsupported.length} 份的 domain 在正文里找不到依据：`)
    unsupported.forEach(item => console.log(`   ${item}`))
    failures.push(`有 ${unsupported.length} 份 domain 与正文不符`)
  } else {
    console.log('domain 依据：标了题材的，正文里都能找到该题材的核心词')
  }
}

// ── styles 只做提示，不算失败 ──
//
// 风格标签（番茄爽文 / 口语化 / 去AI味…）是「这份提示词适合什么口味」的编辑判断，
// 不像 domain 那样能从正文里严格证伪：一份讲「短句成段、爽点前置」的提示词，
// 正文里可能一次都不出现「番茄」两个字，但标 tomato 完全合理。
//
// 所以只列出来给作者复核，不设退出码——把它变成硬失败会逼着去改一堆其实没错的标签。
{
  const STYLE_CUES: Record<string, readonly string[]> = {
    tomato: ['番茄', '飞卢', '爽点'],
    colloquial: ['口语', '不要过度描述', '短句'],
    deslop: ['AI味', 'AI 味', '陈词', '模型腔'],
    zhihu: ['知乎', '盐选'],
    qimao: ['七猫', '保底'],
    literary: ['克制', '留白', '文学'],
  }
  const noBasis: string[] = []
  for (const row of rows) {
    for (const style of row.styles ?? []) {
      const cues = STYLE_CUES[style]
      if (!cues) continue
      const raw = readFileSync(path.join(ROOT, row.rel), 'utf8')
      const body = raw.split(/\n---\n/).slice(1).join('\n---\n')
      const hits = cues.reduce((sum, cue) => sum + body.split(cue).length - 1, 0)
      if (hits === 0) noBasis.push(`${row.rel}  style=${style}`)
    }
  }
  if (noBasis.length) {
    console.log(`\n提示：${noBasis.length} 个 style 标签在正文里找不到原词（属编辑判断，仅供复核，不判失败）`)
  } else {
    console.log('styles 依据：每个风格标签在正文里都能找到对应表述')
  }
}

// ── 每份都必须显式声明 kind ──
// 缺省时会走 normalizedKind 的正则启发式，猜错就是「方法档被当成风格档」，
// 而这两种在注入时的降级话术完全不同。
{
  const missingKind = rows.filter(r => !r.kind)
  if (missingKind.length) {
    console.log(`\n!! 有 ${missingKind.length} 份没写 kind（会走正则猜，方法档可能进风格槽）：`)
    missingKind.forEach(r => console.log(`   ${r.rel}  name=${r.name}`))
    failures.push(`有 ${missingKind.length} 份没写 kind`)
  } else {
    console.log(`\nkind：${rows.length} 份全部显式声明`)
  }
}

// ── applies_to 与注入点是否对得上 ──
// 声明了 applies_to 的 Skill，只会在列出的 purpose 上注入。写错一个字母就永远不注入，
// 而「没注入」在运行时不报错——所以在这里逐条核对，并把每格实际被几份 Skill 覆盖打出来。
const appliesToEntries = Object.entries(index.appliesTo ?? {})
if (appliesToEntries.length) {
  const knownPoints = new Set(Object.keys(index.injectionPoints ?? {}))
  // 两份清单必须一模一样：`index.json` 决定「构建时哪些声明算合法」，
  // `WRITING_SKILL_PURPOSES` 决定「运行时哪些键能写进绑定文件、设置页显示哪几格」。
  // 只改一边的后果是静默的：注入函数认得新键、但没有任何合法路径能绑上它
  // （`plot-outline:chapter` 就是这样白改了一轮）。
  const ledgerOnly = [...knownPoints].filter(point => !(WRITING_SKILL_PURPOSES as readonly string[]).includes(point))
  const runtimeOnly = WRITING_SKILL_PURPOSES.filter(point => !knownPoints.has(point))
  if (ledgerOnly.length || runtimeOnly.length) {
    if (ledgerOnly.length) console.log(`\n!! 只在 index.json、运行时清单没有（这些注入点绑不上）：${ledgerOnly.join(', ')}`)
    if (runtimeOnly.length) console.log(`\n!! 只在运行时清单、index.json 没有（设置页会显示一格永远没有候选的绑定）：${runtimeOnly.join(', ')}`)
    failures.push(`注入点清单不一致：index.json ${knownPoints.size} 个、WRITING_SKILL_PURPOSES ${WRITING_SKILL_PURPOSES.length} 个`)
  } else {
    console.log(`\n注入点清单一致：index.json 与 WRITING_SKILL_PURPOSES 都是 ${knownPoints.size} 个`)
  }

  // 每个注入点都要有阶段：设置页按阶段分组，安装脚本按阶段兜底统计。
  // 缺一个就会在界面上落进「未分组」，或让统计退化成 `xxx/*` 的粗估。
  const stageMap = index.injectionPointStages ?? {}
  const missingStage = [...knownPoints].filter(point => !stageMap[point])
  const staleStage = Object.keys(stageMap).filter(point => !knownPoints.has(point))
  if (missingStage.length || staleStage.length) {
    if (missingStage.length) console.log(`\n!! 注入点没有阶段映射：${missingStage.join(', ')}`)
    if (staleStage.length) console.log(`\n!! 阶段映射里有已不存在的注入点：${staleStage.join(', ')}`)
    failures.push(`injectionPointStages 与 injectionPoints 不一致`)
  } else {
    console.log(`注入点阶段映射：${knownPoints.size} 个全部有阶段`)
  }
  const orphans = appliesToEntries.flatMap(([asset, value]) =>
    value.points.filter(point => !knownPoints.has(point)).map(point => `${asset} → ${point}`))
  if (orphans.length) {
    console.log(`\n!! applies_to 里有 ${orphans.length} 个未知注入点（这些 Skill 永远不会注入）：`)
    orphans.forEach(item => console.log(`   ${item}`))
    failures.push(`applies_to 里有 ${orphans.length} 个未知注入点`)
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

// ── 汇总与退出码 ──
// 放在最后：这个脚本以前从不设置退出码，所以「exit 0」什么也证明不了。
if (failures.length) {
  console.log(`\n✗ ${failures.length} 项检查未通过：`)
  failures.forEach(item => console.log(`  - ${item}`))
  process.exitCode = 1
} else {
  console.log('\n✓ 全部检查通过')
  process.exitCode = 0
}
