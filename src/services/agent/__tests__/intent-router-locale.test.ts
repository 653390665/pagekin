import { afterEach, describe, expect, it } from 'vitest'

import {
  getAllMentionTargets,
  getAllSlashCommands,
  mentionsToToolCalls,
  parseMentions,
  parseSlashCommand,
  searchMentionTargets,
  unresolvedMentionHints,
} from '../intent-router'
import { parseSkillMd, skillRegistry } from '../skill-registry'

afterEach(() => skillRegistry.clear())

describe('Agent intent menu locale', () => {
  it('returns English built-in commands and mention targets without Chinese UI copy', () => {
    const commands = getAllSlashCommands('en-US')
    const mentions = getAllMentionTargets('en-US')

    expect(commands).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'help', displayName: 'Help', description: 'Show available commands and features' }),
    ]))
    expect(mentions).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'architecture', displayName: 'Story architecture' }),
    ]))
    expect(JSON.stringify({ commands, mentions })).not.toMatch(/[\u3400-\u9fff]/u)
    expect(searchMentionTargets('story', 'en-US').map(target => target.value)).toContain('architecture')
  })

  it('uses English writing-skill metadata for an English slash-command menu', () => {
    const skill = parseSkillMd(
      '---\nname: scene-craft\ndisplay_name: Scene Craft\ndescription: Build scenes around consequential choices.\nstage: drafting\n---\nUse concrete action.',
      'scene-craft',
      'user',
      'managed://skills/scene-craft',
      'managed://skills/scene-craft/SKILL.md',
    )!
    skill.metadata.displayName = '场景塑造'
    skill.metadata.description = '以有后果的选择推进场景。'
    skillRegistry.register(skill)

    expect(getAllSlashCommands('en-US')).toContainEqual(expect.objectContaining({
      name: 'scene-craft',
      displayName: 'Scene Craft',
      description: 'Build scenes around consequential choices.',
    }))
    expect(parseSlashCommand('/scene-craft', 'en-US').command?.displayName).toBe('Scene Craft')
  })

  it('parses multi-word English mentions and avoids broken empty prefetch calls', () => {
    const enMentions = parseMentions('Check @Story architecture and @Current chapter and @Knowledge base please', 'en-US')
    expect(enMentions.map(m => m.target.type)).toEqual(['architecture', 'chapter', 'knowledge'])

    expect(mentionsToToolCalls(enMentions, { activeChapterNumber: 3 })).toEqual([
      { toolName: 'read_architecture', args: {} },
      { toolName: 'read_drafts', args: { chapter_number: 3, draft_type: 'latest' } },
    ])
    expect(unresolvedMentionHints(enMentions, 'en-US')).toEqual([
      expect.stringContaining('search_knowledge'),
    ])

    const zhMentions = parseMentions('参考 @当前章节 与 @项目文件', 'zh-CN')
    expect(mentionsToToolCalls(zhMentions)).toEqual([{ toolName: 'list_chapters', args: {} }])
    expect(unresolvedMentionHints(zhMentions, 'zh-CN')).toEqual([
      expect.stringContaining('read_file'),
    ])
  })

  it('filters retired skills from slash menu and parses Chinese displayName with spaces and arguments', () => {
    const active = parseSkillMd(
      '---\nname: asset-xfj-brainstorm\ndisplay_name: 【小飞鸡】五个长篇脑洞 · 通用\ndescription: Brainstorm hooks\nstage: planning\n---\nBrainstorm body',
      'asset-xfj-brainstorm',
      'user',
      'managed://skills/asset-xfj-brainstorm',
      'managed://skills/asset-xfj-brainstorm/SKILL.md',
    )!
    const retired = parseSkillMd(
      '---\nname: legacy-retired\ndisplay_name: Retired Skill\ndescription: Retired\nstage: planning\nretired: true\n---\nOld',
      'legacy-retired',
      'user',
      'managed://skills/legacy-retired',
      'managed://skills/legacy-retired/SKILL.md',
    )!
    skillRegistry.register(active)
    skillRegistry.register(retired)

    const names = getAllSlashCommands('zh-CN').map(c => c.name)
    expect(names).toContain('asset-xfj-brainstorm')
    expect(names).not.toContain('legacy-retired')

    const parsedByDisplay = parseSlashCommand('/【小飞鸡】五个长篇脑洞 · 通用 赛博悬疑', 'zh-CN')
    expect(parsedByDisplay.command?.name).toBe('asset-xfj-brainstorm')
    expect(parsedByDisplay.args).toBe('赛博悬疑')
  })
})
