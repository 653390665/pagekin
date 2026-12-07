import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * 守「重新生成角色名单时，已有角色卡必须被保留」。
 *
 * ## 原来的缺口
 *
 * 角色名单生成只读设定页的自由文本（`protagonistProfile` / `supportingCharacters`），
 * **完全不读 `characters` 表**。于是：
 *
 *   作者建了 12 张角色卡，改过名字、补过关系
 *   → 重新生成角色名单
 *   → 模型从零编 12 个新人
 *   → 原来那 12 张卡变成孤儿
 *
 * `guardCharacterRegeneration` 拦的是「有蓝图时不准重生成」，
 * 不解决「有角色卡时怎么办」。
 *
 * ## 一个容易踩空的细节
 *
 * 身份清单里，关系引用的是 `targetSlotId`，而角色卡里存的是人名。
 * 只把名字交给模型，它要么编一个 slotId、要么把关系全丢掉——
 * 两种都会让已有角色的关系网断掉。所以已有角色必须带**确定的 slotId**。
 */

const source = (relative: string) => readFileSync(path.join(process.cwd(), relative), 'utf8')

describe('角色名单生成读已有角色卡', () => {
  const command = source('src/services/workflows/commands/architecture.command.ts')

  it('生成名单前读取角色卡', () => {
    expect(command).toContain('db:character-roster-read')
    // 读取要发生在组装 manifestContext 之前
    const read = command.indexOf('db:character-roster-read')
    const context = command.indexOf('const manifestContext = {')
    expect(read).toBeGreaterThan(0)
    expect(context).toBeGreaterThan(read)
  })

  it('已有角色带确定的 slotId', () => {
    /*
     * 只给名字不够：关系引用 targetSlotId，模型需要一一对应。
     */
    expect(command).toMatch(/slotId:\s*`slot-\$\{index \+ 1\}`/)
  })

  it('关系目标也换成 slotId，对不上的丢弃', () => {
    expect(command).toContain('targetSlotId')
    // 找不到目标时返回 null 并在 filter 里丢掉，不留人名当 slotId
    expect(command).toMatch(/targetIndex < 0/)
  })

  it('只带名字/身份/关系，不带完整档案', () => {
    /*
     * 完整档案（外貌/性格/能力/来历）属于「角色详情」那一步。
     * 放进名单这一步会挤占预算，还会让模型以为要照抄整份档案。
     */
    const block = command.slice(
      command.indexOf('db:character-roster-read'),
      command.indexOf('const manifestContext = {'),
    )
    for (const field of ['appearance', 'personality', 'abilities', 'background', 'motivation']) {
      expect(block, `名单上下文里不该带 ${field}`).not.toContain(`entry.${field}`)
    }
  })

  it('读失败不阻断生成（第一次生成时没有角色卡是常态）', () => {
    expect(command).toMatch(/db:character-roster-read'[\s\S]{0,200}\.catch\(\(\) => null\)/)
  })

  it('第一次生成时不注入 existingCharacters 键', () => {
    /*
     * 空清单时若注入「existingCharacters: []」，模型会以为
     * 「有 0 个已有角色，所以要全部新建」，反而更容易编。
     * 条件展开只在非空时加这个键。
     */
    expect(command).toMatch(/existingNames\.length > 0 \? \{ existingCharacters: existingNames \}/)
  })

  it('提示词要求保留已有角色', () => {
    const prompt = source('src/services/prompt-language.ts')
    expect(prompt).toContain('existingCharacters')
    expect(prompt).toContain('原样保留')
    // 英文侧也要有
    expect(prompt).toContain('already exist: keep their name and role')
  })

  it('这段要求只在真的带角色卡时才进 prompt', () => {
    /*
     * 身份清单这一步的 prompt 有 32768 字节硬上限，实测余量只剩几十字节。
     * 无条件加 250 字节说明会让「预算超限」那条测试从「第二次调用才抛」
     * 变成「第一次调用前就抛」——功能没坏，但把原有的降级路径挤掉了。
     *
     * 所以这段说明必须挂在 `context.includes('existingCharacters')` 上。
     */
    const prompt = source('src/services/prompt-language.ts')
    const zhBlock = prompt.slice(prompt.indexOf('manifestTask: (context, minimum)'), prompt.indexOf('detailTask: input'))
    expect(zhBlock).toContain("context.includes('existingCharacters')")
    const enBlock = prompt.slice(prompt.indexOf('[Identity-planning context]'), prompt.indexOf('[Character-detail context]'))
    expect(enBlock).toContain("context.includes('existingCharacters')")
  })
})
