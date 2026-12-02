/**
 * 从压缩包的原始导出提取「作者自己写的元数据」，写成 data/prompt-assets/raw-meta.json。
 *
 * 为什么要单独一步：
 *   `ingest-prompt-assets.mjs` 只保留了四轴分类，把论坛头部里的
 *   **描述 / 分组 / 创建时间 / 更新时间** 全丢了。而这几项里有作者自己写的
 *   使用说明（「接着第一步内容直接跟ai助手对话」）和时间线（判断版本先后）。
 *
 * 用法：
 *   node scripts/prompt-assets/extract-raw-meta.mjs <解压后的 markdown 目录>
 */
import fs from 'node:fs'
import path from 'node:path'

const srcDir = process.argv[2]
if (!srcDir) {
  console.error('用法: node scripts/prompt-assets/extract-raw-meta.mjs <markdown 目录>')
  process.exit(1)
}

const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }

/**
 * 从作者写的描述里去掉营销尾巴。
 *
 * 原始描述经常夹带：「私密提示词请联系微信 xxxxx」「定制提示词和反馈建议QQ:57518890」
 * 「推荐使用【灵光版】」。这些是导流广告，不是用法说明。
 *
 * 与 `ingest-prompt-assets.mjs` 的 MARKETING_LINE_SIGNALS 同一套判据——
 * 那边清的是正文，这边清的是描述，规则必须一致，否则同一句话在一处被删、
 * 在另一处还留着。
 */
const MARKETING_SIGNALS = [
  /推荐使用/,
  /反馈建议/,
  /私密提示词请/,
  /定制提示词和反馈建议/,
  /进一步了解.*私密提示词/,
  /联系微信/,
  /联系QQ/i,
  /QQ[:：]\s*\d+/,
  /微信[:：]\s*\d+/,
  /\d{8,}/,
  /@\S+/,
]

function stripMarketing(text) {
  return text
    .split(/\n+/)
    .filter(line => !MARKETING_SIGNALS.some(signal => signal.test(line)))
    .join('\n')
    .trim()
}

/** 「第 N 步」→ 数字。标题优先，其次作者写的描述。 */
function stepOf(text) {
  if (!text) return null
  const match = text.match(/第([一二三四五六七八九十\d]+)步/)
  if (!match) return null
  const value = CN_NUM[match[1]] ?? Number(match[1])
  return Number.isSafeInteger(value) ? value : null
}

/**
 * 系列名：作者 + 标题里的系列词。
 *
 * 为什么不自己造：作者的命名本身就区分了系列——
 * 「【小飞鸡】爆款短篇第一步，词条+详细脑洞生成」
 * 「【风华出品】老福特乙女大纲(第二步）②」
 *
 * 规则：去掉「第N步」「(第N步）②」这类步号与分支号，再去掉步号后面的
 * 整段说明（逗号/括号后的部分），剩下的就是系列名。
 */
function seriesOf(title) {
  let series = title
    // 删掉「第一步」与「(第二步）②」这种步号片段
    .replace(/[（(]\s*第[一二三四五六七八九十\d]+步\s*[）)]/g, '')
    .replace(/第[一二三四五六七八九十\d]+步/g, '')
    .replace(/[①②③④⑤⑥⑦⑧⑨⑩]/g, '')
    .trim()
  // 步号后面往往跟一段说明：「……第一步，词条+详细脑洞生成」
  // 有步号时，逗号之后的部分是这一步做什么，不是系列名。
  if (/第[一二三四五六七八九十\d]+步/.test(title)) {
    series = series.split(/[，,]/)[0]
  }
  return series.replace(/\s+/g, ' ').replace(/[，,。、\s]+$/, '').trim()
}

const files = fs.readdirSync(srcDir).filter(f => f.endsWith('.md') && !f.startsWith('_'))
const rows = {}

for (const file of files) {
  const raw = fs.readFileSync(path.join(srcDir, file), 'utf8')
  const head = raw.slice(0, 1600)
  const pick = label => {
    const match = head.match(new RegExp(`[-*]\\s*\\*\\*${label}\\*\\*\\s*[：:]\\s*(.+)`))
    return match ? match[1].trim() : ''
  }
  const title = (head.match(/^#\s+(.+)$/m) ?? [])[1]?.trim() ?? file.replace(/\.md$/, '')
  const descBlock = (head.match(/## 描述\s*\n+([\s\S]*?)(?=\n## )/) ?? [])[1]?.trim() ?? ''
  // 「暂无描述」是论坛的占位，不是作者写的内容
  const description = descBlock === '暂无描述' ? '' : stripMarketing(descBlock)

  const authorRaw = pick('作者')
  const range = pick('创建 / 更新').split('/').map(s => s.trim())

  rows[title] = {
    author: authorRaw.replace(/（user_id.*$/, '').trim(),
    category: pick('分类'),
    group: pick('分组'),
    created: range[0] ?? '',
    updated: range[1] ?? '',
    description,
    step: stepOf(title) ?? stepOf(description),
    series: seriesOf(title),
  }
}

const out = 'data/prompt-assets/raw-meta.json'
fs.writeFileSync(out, `${JSON.stringify(rows, null, 2)}\n`, 'utf8')

const withStep = Object.values(rows).filter(r => r.step).length
const withDesc = Object.values(rows).filter(r => r.description).length
console.log(`提取 ${Object.keys(rows).length} 份 → ${out}`)
console.log(`  有步号: ${withStep}`)
console.log(`  有作者描述: ${withDesc}`)
console.log(`  有更新时间: ${Object.values(rows).filter(r => r.updated).length}`)
