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
 * 装多少条没有上限；限制的是「同时生效」。绑定是**一注入点一格**（见 `index.json` 的
 * `injectionPoints`），所以一条线的五个规划步骤可以各绑各的。
 * 只有同一注入点里落了两条以上时才需要挑——`--line` 会把那几处单独列出来。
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

/**
 * 应用当前在读哪个 generation。
 *
 * **权威是 `.migration/receipt.json`，不是目录名。** 主进程把它写进
 * `VELA_HOME = <数据根>/generations/<receipt.generation>`（见 global-data-migration.ts
 * 的 ready()），`skills:list-user` 只读那一层。以前这里按目录名字典序取最大——
 * 迁移产生新 generation 后，若新 UUID 排序更小，脚本就会写进应用永远不读的目录，
 * 而且不报错。作者只看到「装了但设置页里没有」。
 *
 * 没有 receipt（首次启动前、脚本测试）时才退回「唯一目录」，多个目录直接报错而不是猜。
 */
function generationsRoot() {
  const base = appDataRoot()
  const root = path.join(base, 'generations')
  if (!existsSync(root)) throw new Error(`找不到 generations 目录：${root}\n先启动一次 Pagekin，它会创建全局数据根。`)
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.endsWith('.staging'))
    .map(entry => entry.name)

  const receiptPath = path.join(base, '.migration', 'receipt.json')
  if (existsSync(receiptPath)) {
    let receipt
    try {
      receipt = JSON.parse(readFileSync(receiptPath, 'utf8'))
    } catch {
      throw new Error(`.migration/receipt.json 读不出来（${receiptPath}）。先启动一次 Pagekin 让它完成迁移。`)
    }
    const generation = receipt?.generation
    if (receipt?.completed === true && typeof generation === 'string' && /^[a-f0-9-]{36}$/.test(generation)) {
      if (!dirs.includes(generation)) {
        throw new Error(
          `receipt 指向的 generation 不存在：${generation}\n` +
          `generations/ 里实际有：${dirs.join(', ') || '(空)'}\n` +
          '这不是可以猜的情况——先启动一次 Pagekin，让它把迁移跑完。',
        )
      }
      return { generation, skills: path.join(root, generation, 'skills'), source: 'receipt' }
    }
    throw new Error(`.migration/receipt.json 内容不完整（completed=${receipt?.completed}，generation=${generation}）`)
  }

  if (dirs.length !== 1) {
    throw new Error(
      `没有 .migration/receipt.json，且 generations/ 里有 ${dirs.length} 个目录：${dirs.join(', ')}\n` +
      '无法确定应用正在读哪一个。先启动一次 Pagekin（会写 receipt），或用 AI_NOVEL_APP_DATA_HOME 指向隔离的测试目录。',
    )
  }
  return { generation: dirs[0], skills: path.join(root, dirs[0], 'skills'), source: 'single-directory' }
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
    format: pick('format'),
    domain: pick('domain'),
    styles: pick('styles').replace(/^\[|\]$/g, ''),
    advisory: pick('bind_recommendation') === 'advisory',
    advisoryReason: pick('advisory_reason'),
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
  console.log(`\n${line.stepCount} 步流程；绑定是「一注入点一格」，这条线落在 ${Object.keys(line.injectionPoints ?? {}).length} 处注入点。\n`)
  for (const step of line.steps) {
    const points = index.appliesTo?.[step.asset]?.points
    const where = points ? points.join(', ') : step.slots.length ? `${step.slots.join(', ')}（该阶段全部注入点）` : `（${step.disposition}，不进 Skill）`
    console.log(`${String(step.step).padStart(2)}. ${step.use.padEnd(26)} ${where}`)
    console.log(`    ${step.asset}`)
    if (step.note) console.log(`    ${step.note}`)
  }
  const byPoint = {}
  for (const step of line.steps) {
    const points = index.appliesTo?.[step.asset]?.points
      ?? (step.slots.length ? [`${step.slots[0].split('/')[0]}/*`] : [])
    for (const point of points) (byPoint[point] ??= []).push(step.step)
  }
  console.log('')
  for (const [point, stepNumbers] of Object.entries(byPoint)) {
    const picks = stepNumbers.length > 1
      ? `${stepNumbers.length} 步落在同一处（第 ${stepNumbers.join('、')} 步）——这一格只能绑一条`
      : `只有第 ${stepNumbers[0]} 步，绑上即可`
    console.log(`  ${point.padEnd(30)} ${picks}`)
  }
  const contested = Object.entries(byPoint).filter(([, steps]) => steps.length > 1)
  console.log(contested.length
    ? `\n其余注入点都是各绑各的；只有上面 ${contested.length} 处要挑。`
    : '\n每一步都能各绑各的，没有需要取舍的注入点。')
  process.exit(0)
}

if (args.includes('--list') || args.length === 0 || (args.length === 1 && dry)) {
  const inLine = new Set(index.lines.flatMap(line => line.skillIds))
  const parentIds = new Set((index.parents ?? []).map(p => p.skillId))
  const grouped = {
    '产品线内（--line 可一次装齐）': units.filter(u => inLine.has(u.id)),
    '拆分前父本（已拆成两条分支，一般不要绑）': units.filter(u => !inLine.has(u.id) && parentIds.has(u.id)),
    '散件（不属于任何产品线，只能 --all / --search / --id）': units.filter(u => !inLine.has(u.id) && !parentIds.has(u.id)),
  }
  for (const [title, list] of Object.entries(grouped)) {
    console.log(`\n${title}  ${list.length} 条`)
    const byStage = {}
    for (const u of list) (byStage[u.meta.stage] ??= []).push(u)
    for (const stage of ['planning', 'drafting', 'refinement', 'review']) {
      for (const u of byStage[stage] ?? []) {
        const mark = u.meta.advisory ? ' ⚠临时绑' : ''
        console.log(`  ${String((u.meta.bytes / 1024).toFixed(0)).padStart(3)}KB ${stage.padEnd(10)} ${u.meta.kind.padEnd(8)} ${u.id.padEnd(42)} ${u.meta.displayName}${mark}`)
      }
    }
  }
  console.log(`\n共 ${units.length} 条。用 --lines / --line / --stage / --search / --id / --all 选择。`)
  console.log(`  --all 默认跳过 ${parentIds.size} 份拆分前父本；要装它们加 --with-parents。`)
  console.log('示例：node scripts/prompt-assets/install-prompt-skills.mjs --line xfj-long --dry')
  process.exit(0)
}

const picks = []
const lineId = flag('--line')
const stage = flag('--stage')
const search = flag('--search')
const id = flag('--id')

/**
 * `--verify`：装进去的和构建产物是否逐字节一致。
 *
 * 没有这个命令时，改完 build 重装后只能靠猜「装对没有」——这次是靠手工算 SHA256
 * 才发现两边一致。装盘根由 generationsRoot() 决定，和安装时是同一条规则，
 * 所以它也能抓出「上次写进了应用不读的 generation」。
 *
 * 范围：默认只核对**已装的**（不同 / 多余），不因为「你只装了一条线」就报缺失。
 * 想看完整覆盖就加 `--all`（要求 118 份全在），或配合 `--line` / `--stage` 限定范围。
 */
if (args.includes('--verify')) {
  const target = generationsRoot()
  const requested = args.includes('--with-parents')
  const lineArg = flag('--line')
  const stageArg = flag('--stage')
  const idArg = flag('--id')

  // 期望集合：显式给了选择器就按选择器算；否则按 `installed.json` 记录的「上次装了什么」算。
  // 用记录而不是「现在磁盘上有什么」——否则有人删掉一份，它就不在「已装」里，
  // `--verify` 反而报「缺 0」，把删掉这件事自己也藏起来了。
  let expected
  let scopeNote = ''
  if (args.includes('--all')) expected = units
  else if (lineArg) {
    const line = index.lines.find(l => l.id === lineArg)
    if (!line) { console.error(`没有这条产品线：${lineArg}`); process.exit(1) }
    // 装了父本才算期望 —— 与安装时同一条规则，否则 --verify 会永远报「缺失 N 份父本」。
    const lineParents = (index.parents ?? []).filter(p => p.line === lineArg).map(p => p.skillId)
    const ids = requested ? [...line.skillIds, ...lineParents] : line.skillIds
    expected = ids.map(skillId => byId.get(skillId)).filter(Boolean)
  } else if (stageArg) expected = units.filter(u => u.meta.stage === stageArg)
  else if (idArg) expected = units.filter(u => u.id === idArg)
  else {
    const installedPath = path.join(SKILLS, 'installed.json')
    const recorded = existsSync(installedPath)
      ? (JSON.parse(readFileSync(installedPath, 'utf8'))?.units ?? []).map((unit) => unit.id)
      : []
    if (recorded.length) {
      expected = recorded.map(id => byId.get(id)).filter(Boolean)
      scopeNote = `按 installed.json 记录的 ${recorded.length} 份`
    } else {
      expected = null
      scopeNote = '已装的全部（没有 installed.json，按磁盘现况）'
    }
  }

  console.log(`核对：${target.skills}`)
  console.log(`generation：${target.generation}（来源：${target.source}）`)
  console.log(`范围：${expected ? `${expected.length} 份（${scopeNote || '按参数'}）` : scopeNote}${requested ? '，含拆分前父本' : ''}\n`)

  const installedNames = existsSync(target.skills)
    ? readdirSync(target.skills, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && existsSync(path.join(target.skills, entry.name, 'SKILL.md')))
      .map(entry => entry.name)
    : []

  const candidates = expected ?? units.filter(u => installedNames.includes(u.meta.name || u.id))
  const same = [], different = [], missing = []
  for (const unit of candidates) {
    const dirName = unit.meta.name || unit.id
    const installed = path.join(target.skills, dirName, 'SKILL.md')
    if (!existsSync(installed)) { missing.push(unit.id); continue }
    if (readFileSync(installed).equals(readFileSync(unit.file))) same.push(unit.id)
    else different.push(unit.id)
  }

  // 装盘里多出来的：不是这次构建产出的，或者 id 改过名。
  const known = new Set(candidates.map(u => u.meta.name || u.id))
  const extra = installedNames.filter(name => !known.has(name))
  const notInstalled = units.length - installedNames.length

  if (different.length) {
    console.log(`内容不同 ${different.length} 份（装的是旧版本，重装即可）：`)
    different.forEach(id => console.log(`   ${id}`))
  }
  if (missing.length) {
    console.log(`缺失 ${missing.length} 份：`)
    missing.forEach(id => console.log(`   ${id}`))
  }
  if (extra.length) {
    console.log(`范围外 ${extra.length} 份（装盘里有、不在这次核对范围）：`)
    extra.slice(0, 20).forEach(name => console.log(`   ${name}`))
    if (extra.length > 20) console.log(`   ……还有 ${extra.length - 20} 份`)
  }

  console.log(`\n一致 ${same.length} ／ 不同 ${different.length} ／ 缺失 ${missing.length}`)
  if (!expected) console.log(`构建产物另有 ${notInstalled} 份没装（加 --all 可要求全装齐）`)

  // 只看这次范围内的问题决定退出码；范围外的是信息，不是失败。
  process.exit(different.length || missing.length ? 1 : 0)
}

// --all 跳过拆分前父本：它们的正文是「两套口径拼在一起」的原件，
// 装进去绑上就等于撤销拆分。明确点名（--id）或加 --with-parents 才装。
const parentIds = new Set((index.parents ?? []).map(p => p.skillId))
if (args.includes('--all')) {
  const all = units.filter(u => args.includes('--with-parents') || !parentIds.has(u.id))
  picks.push(...all)
  if (parentIds.size && !args.includes('--with-parents')) {
    console.log(`--all 跳过 ${parentIds.size} 份拆分前父本（已拆成两条分支；要装它们加 --with-parents）`)
  }
}
if (lineId) {
  const line = index.lines.find(l => l.id === lineId)
  if (!line) {
    console.error(`没有这条产品线：${lineId}\n用 --lines 看有哪些。`)
    process.exit(1)
  }
  picks.push(...line.skillIds.map(skillId => byId.get(skillId)).filter(Boolean))
  // 一条线默认只装分支（skillIds 里本来就不含父本）。要连父本一起装，和 --all 用同一个开关。
  const lineParents = (index.parents ?? []).filter(p => p.line === lineId).map(p => p.skillId)
  if (lineParents.length && args.includes('--with-parents')) {
    picks.push(...lineParents.map(skillId => byId.get(skillId)).filter(Boolean))
  } else if (lineParents.length) {
    console.log(`这条线的 ${lineParents.length} 份拆分前父本没装（要装加 --with-parents）`)
  }
}
if (stage) picks.push(...units.filter(u => u.meta.stage === stage))
if (id) {
  const hit = units.filter(u => u.id === id)
  if (hit.length === 0) { console.error(`没有这个 id：${id}`); process.exit(1) }
  picks.push(...hit)
}
if (search) {
  const q = search.toLowerCase()
  // 名字之外也搜四轴标签：`--search 通用` 应该能找到 domain=通用 的那批，
  // `--search 长篇` 应该能找到 format=long 的 41 条——以前只能碰名字里有那个词的。
  //
  // 别名表按「中文标签」与「frontmatter 里的英文键」双向都能命中，
  // 所以 `--search 去AI味` 和 `--search deslop` 走同一条路。
  const ALIASES = {
    // format
    '长篇': 'format:long', long: 'format:long',
    '短篇': 'format:short', short: 'format:short',
    '通用': 'format:universal', universal: 'format:universal',
    // domain
    '克苏鲁': 'domain:cthulhu', cthulhu: 'domain:cthulhu',
    '宝可梦': 'domain:pokemon', pokemon: 'domain:pokemon',
    '乙女': 'domain:otome', '老福特': 'domain:otome', otome: 'domain:otome',
    '二次元': 'domain:anime', anime: 'domain:anime',
    // styles
    '番茄': 'styles:tomato', '番茄爽文': 'styles:tomato', tomato: 'styles:tomato',
    '知乎': 'styles:zhihu', '知乎短篇': 'styles:zhihu', zhihu: 'styles:zhihu',
    '七猫': 'styles:qimao', '七猫保底': 'styles:qimao', qimao: 'styles:qimao',
    '口语': 'styles:colloquial', '口语化': 'styles:colloquial', colloquial: 'styles:colloquial',
    '去ai': 'styles:deslop', '去ai味': 'styles:deslop', '去 ai 味': 'styles:deslop', deslop: 'styles:deslop',
    '文学': 'styles:literary', '克制文学': 'styles:literary', literary: 'styles:literary',
  }
  const wanted = ALIASES[q]
  const styleList = (u) => u.meta.styles.split(',').map(s => s.trim()).filter(Boolean)

  picks.push(...units.filter(u => {
    if (u.id.toLowerCase().includes(q)) return true
    if (u.meta.displayName.toLowerCase().includes(q)) return true
    if (u.meta.sourceAsset.toLowerCase().includes(q)) return true
    // 标签命中：先看别名，再看原始值（`--search cthulhu` 这种）。
    if (wanted?.startsWith('format:') && u.meta.format === wanted.slice(7)) return true
    if (wanted?.startsWith('domain:') && u.meta.domain === wanted.slice(7)) return true
    if (wanted?.startsWith('styles:') && styleList(u).includes(wanted.slice(7))) return true
    if (u.meta.domain.toLowerCase() === q) return true
    if (u.meta.format.toLowerCase() === q) return true
    if (styleList(u).includes(q)) return true
    return false
  }))
}

const unique = [...new Map(picks.map(u => [u.id, u])).values()]
if (unique.length === 0) {
  console.error('没有匹配的 Skill。用 --list 或 --lines 看有哪些。')
  process.exit(1)
}

// 按**注入点**统计，而不是按阶段。
//
// 没声明 `applies_to` 的 Skill 是「该阶段每个注入点都注入」，要记到所属阶段的
// **每一处**注入点上。压成 `planning/*` 会得出「planning 有 66 条、只挑一条」的
// 错误结论；反过来把这 66 条塞进每一个规划注入点也不对。
// 兜底要按**阶段内该注入点是否真有候选**来算，而不是这张羊皮纸式的粗估。
/**
 * 注入点 → 阶段。用 `index.json` 的 `injectionPointStages`（构建期生成的权威表），
 * 不再从「谁声明了它」反查——审稿、修稿、导入这几组资产全都没写 `applies_to`，
 * 反查会得到空集合，兜底就退化成一个笼统的 `review/*`。
 */
const stageOfPoint = point => index.injectionPointStages?.[point]

const pointsOf = unit => {
  // 先按 skillId 反查资产名，再取它声明的注入点。
  const asset = index.assets?.find(a =>
    a.skillId === unit.id || a.variants?.includes(unit.id))
  const declared = asset ? index.appliesTo?.[asset.name]?.points : undefined
  if (declared) return declared
  // 没声明 = 该阶段**每一处**注入点都注入。取全表的阶段归属，不能只从 appliesTo 里找：
  // 审稿和修稿没有任何资产写过 applies_to，从声明反查会得到空集合，最后退化成一个笼统的
  // `review/*`，看着像「两处其实是一处」。
  const stage = unit.meta.stage
  const inStage = Object.entries(index.injectionPointStages ?? {})
    .filter(([, value]) => value === stage)
    .map(([point]) => point)
  return inStage.length ? inStage : [`${stage}/*`]
}
const pointCount = {}
for (const unit of unique) {
  const points = pointsOf(unit)
  for (const point of points.length ? points : [`${unit.meta.stage}/*`]) (pointCount[point] ??= []).push(unit)
}

const target = generationsRoot()
console.log(`目标：${target.skills}`)
console.log(`generation：${target.generation}（来源：${target.source === 'receipt' ? '.migration/receipt.json（应用正在读的那个）' : '目录里唯一的一个'}）`)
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
  // 两类原因分开说。混成一句「产出的是分析报告」会把章纲说成报告——
  // 作者看到「我装的是章纲，怎么说是报告」会以为自己装错了文件。
  const conflicts = advisory.filter(u => u.meta.advisoryReason === 'shape-conflict')
  const reports = advisory.filter(u => u.meta.advisoryReason !== 'shape-conflict')
  if (reports.length) {
    console.log('\n⚠ 这几条产出的是分析报告，绑死会污染该阶段的输出合同：')
    for (const unit of reports) console.log(`  ${unit.meta.displayName}`)
    console.log('  用法：临时绑 → 跑一次 → 解绑；或把跑出来的报告粘进知识库（正文页「粘贴文本」）。')
  }
  if (conflicts.length) {
    console.log('\n⚠ 这几条的输出格式与所在那一步的合同冲突，绑上可能直接解析失败：')
    for (const unit of conflicts) console.log(`  ${unit.meta.displayName}`)
    console.log('  用法：临时绑 → 跑一次 → 把结果复制出来 → 解绑。这类不是「报告」，是「格式不对」。')
  }
}

const mutexLines = index.slotMutex.filter(m => unique.some(u => u.meta.line === m.line))
if (mutexLines.length) {
  console.log('\n⚠ 同一格里互斥的：')
  for (const entry of mutexLines) {
    console.log(`  ${entry.slot}：${entry.options.join('  /  ')}`)
    console.log(`    ${entry.reason}`)
  }
}

const crowded = Object.entries(pointCount)
  .filter(([, list]) => list.length > 1)
  .map(([point, list]) => `${point} 有 ${list.length} 条`)
if (crowded.length) {
  console.log(`\n提醒：这几处注入点各落了多条，绑的时候每处只能挑一条：`)
  for (const row of crowded) console.log(`  ${row}`)
  console.log('其余注入点都是一对一，不必取舍。')
} else {
  console.log('\n每条注入点最多一份，绑上就能用，不必取舍。')
}

if (!dry) {
  writeFileSync(path.join(SKILLS, 'installed.json'), JSON.stringify({
    installedAt: new Date().toISOString(),
    generation: target.generation,
    generationSource: target.source,
    line: lineId ?? null,
    units: unique.map(u => ({ id: u.id, name: u.meta.name, stage: u.meta.stage, kind: u.meta.kind, line: u.meta.line })),
  }, null, 2), 'utf8')
  console.log('\n装好了。在 Pagekin「设定 → 写作 Skills → 本机 Skill」点刷新。')
  console.log('然后按注入点绑定：每一步一格，方法档和风格档各一份。')
  console.log('确认装进去的和构建产物一致：--verify')
}
