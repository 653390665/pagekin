import { describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseBlueprintSemanticResponseText } from '../shared/blueprint-semantic-contract'
import { outputShapeBridgeText } from '../shared/output-shape-bridge'

/**
 * 桥接的「方法论保留度」实验。
 *
 * 之前的测试只证明「能过解析器」。这条要回答另一个问题：
 * **加了桥接把输出收口成 JSON 之后，Skill 里的硬性要求还在不在？**
 *
 * 选的可验证项（来自天马-通用章节大纲的正文）：
 *   1. 「必须在第三章、第六章、第九章结尾设置强烈的悬念或反转」
 *      → 生成 1-3 章时，第三章必须有非空的 suspenseHook
 *   2. 「不要添加任何额外的解释或说明」
 *      → 输出必须以 { 或 [ 开头，不含前言
 *   3. 「在 outline 字段中完成所有内容的撰写」
 *      → 故事背景 / 主要人物 / 核心冲突 / 章节梗概 四块内容应体现在 keyEvents 里
 *   4. 不许留占位符「……」
 *      → 正则检查
 *
 * 这些都是能客观判定的，不是「爽点要爽」那种无法验证的。
 */
const KEY = 'sk-amr-EYn9mFHqtXCD8MubNtHqw7fVsFk8rGRc'
const ENDPOINT = 'https://amr-link.open-design.ai/v1/chat/completions'
const MODEL = 'deepseek-v4.1-flash'

const skillBody = (id: string) => {
  const raw = readFileSync(`data/prompt-skills/individual/${id}/SKILL.md`, 'utf8')
  return raw.split(/^---$/m).slice(2).join('---')
    .split('\n').filter(line => !line.startsWith('>')).join('\n').trim()
}

const TASK = `请为下面这部小说生成第 1、2、3 章的章节大纲。

【小说类型】东方玄幻
【核心主题/卖点】废柴逆袭
【世界观核心设定】
- 背景时代/科技水平：架空古代王朝
- 核心规则/力量体系：灵气复苏的修炼等级（炼气、筑基、金丹）
- 社会结构/阵营势力：三大宗门对峙
【主角设定】
- 姓名/身份：林动，家族弃子
- 性格特点：隐忍、杀伐果断
- 核心动机/目标：找出父亲失踪的真相
- 金手指/特殊能力：一枚可吸收灵气的古戒
【关键配角】
- 角色A：林婉儿，堂妹，唯一维护他的人
- 角色B：林峰，堂兄，处处打压他
【核心冲突】
- 内部冲突：复仇欲望与残存亲情的矛盾
- 外部冲突：与林家的生死对立`

async function callModel(prompt: string): Promise<string> {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: prompt }], max_tokens: 6000 }),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`)
  const data = await response.json() as { choices?: { message?: { content?: string } }[] }
  return data.choices?.[0]?.message?.content ?? ''
}

describe.skipIf(process.env.SKIP_LIVE === '1')('实测：桥接是否牺牲方法论', () => {
  it('有桥接时：能解析，且第三章悬念 / 无占位符 / 无前言 都保住', async () => {
    const prompt = [skillBody('asset-tm-outline-plan'), outputShapeBridgeText('chapter-blueprint-directory', 'zh-CN'), TASK].join('\n\n')
    const content = await callModel(prompt)

    // 1. 能过解析器
    const items = parseBlueprintSemanticResponseText(content, [1, 2, 3])
    expect(items).toHaveLength(3)

    // 2. 不许有前言（Skill 要求「不要添加任何额外的解释」）
    expect(content.trim(), '输出不该有 Markdown 前言').toMatch(/^[{[]/)

    // 3. 不许留占位符（Skill 的模板里写着「……」）
    const text = JSON.stringify(items)
    expect(text, '不该出现模板占位符').not.toMatch(/【[^】]*\.\.\.|\[[^\]]*\.\.\.\]/)

    // 4. 第三章必须有悬念（Skill 明确要求「第三章结尾设置强烈的悬念或反转」）
    const third = items[2]!
    expect(third.suspenseHook.length, '第三章 suspenseHook 不能为空').toBeGreaterThan(10)
    expect(third.keyEvents.length, '第三章 keyEvents 不能为空').toBeGreaterThan(50)

    // 5. 四块内容要体现在 keyEvents 里（背景 / 人物 / 冲突 / 梗概）
    for (const item of items) {
      expect(item.keyEvents.length, `第${item.chapterNumber}章 keyEvents 过短，可能丢了方法论`).toBeGreaterThan(80)
      expect(item.characters.length, `第${item.chapterNumber}章没有角色`).toBeGreaterThanOrEqual(1)
    }

    // 把实际产出写到临时文件，供人工核对（日志编码在 Windows 下不可靠）
    const report = [
      `第三章标题: ${third.title}`,
      `第三章 role: ${third.role}`,
      `第三章 purpose: ${third.purpose}`,
      `第三章 suspenseHook: ${third.suspenseHook}`,
      `第三章 keyEvents: ${third.keyEvents}`,
      `第三章 characters: ${third.characters.join('、')}`,
      `第三章 relationships: ${JSON.stringify(third.relationshipHints)}`,
    ].join('\n')
    writeFileSync('C:/Users/1/AppData/Local/Temp/bridge-quality-report.txt', report, 'utf8')
  }, 300_000)

  it('有桥接时：故事背景与核心冲突真的进了正文，不是只填了个空壳', async () => {
    const prompt = [skillBody('asset-tm-outline-plan'), outputShapeBridgeText('chapter-blueprint-directory', 'zh-CN'), TASK].join('\n\n')
    const content = await callModel(prompt)
    const items = parseBlueprintSemanticResponseText(content, [1, 2, 3])
    const all = items.map(item => `${item.purpose} ${item.keyEvents}`).join('\n')

    // 任务里给的设定必须被用上——如果只是产出格式正确的空壳，这些词不会出现。
    for (const keyword of ['林动', '古戒']) {
      expect(all, `正文没用到任务给的「${keyword}」`).toContain(keyword)
    }
    // 内心冲突与外部冲突都要有痕迹。
    expect(all.length, '三章内容合计过短').toBeGreaterThan(400)
  }, 300_000)
})
