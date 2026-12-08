/**
 * 意图路由 + / 命令解析
 *
 * 负责：
 * 1. 解析 /command 格式的斜杠命令
 * 2. 解析 @mention 格式的上下文提及
 * 3. 路由用户消息到对应的处理逻辑
 */

import { skillRegistry, type LoadedSkill } from './skill-registry'
import type { Locale } from '../../i18n/types'

// ===== 类型定义 =====

/** / 命令 */
export interface SlashCommand {
  /** 命令名（不含 /） */
  name: string
  /** 显示名称 */
  displayName: string
  /** 描述 */
  description: string
  /** 来源类型 */
  source: 'builtin_command' | 'skill'
  /** 关联的 Skill（如有） */
  skill?: LoadedSkill
}

/** @ 提及目标 */
export interface MentionTarget {
  /** 提及类型 */
  type: 'chapter' | 'character' | 'architecture' | 'blueprint' | 'knowledge' | 'file'
  /** 显示名称 */
  displayName: string
  /** 提及值（传递给 Tool） */
  value: string
}

/** 提及解析结果 */
export interface ParsedMention {
  target: MentionTarget
  /** 在原文中的起止位置 */
  start: number
  end: number
}

// ===== / 命令管理 =====

/** 内置 / 命令列表 */
function builtinCommands(locale: Locale): SlashCommand[] {
  const text = (zhCN: string, enUS: string) => locale === 'en-US' ? enUS : zhCN
  return [
    {
      name: 'clear',
      displayName: text('清空对话', 'Clear conversation'),
      description: text('清空当前对话历史', 'Clear the current conversation history'),
      source: 'builtin_command',
    },
    {
      name: 'new',
      displayName: text('新对话', 'New conversation'),
      description: text('开始一个新的对话', 'Start a new conversation'),
      source: 'builtin_command',
    },
    {
      name: 'help',
      displayName: text('帮助', 'Help'),
      description: text('显示可用的命令和功能列表', 'Show available commands and features'),
      source: 'builtin_command',
    },
    {
      name: 'status',
      displayName: text('项目状态', 'Project status'),
      description: text('查看当前项目的状态和进度', 'View the current project status and progress'),
      source: 'builtin_command',
    },
  ]
}

/**
 * 获取所有可用的 / 命令（内置 + Skill）
 */
export function getAllSlashCommands(locale: Locale = 'zh-CN'): SlashCommand[] {
  const commands = builtinCommands(locale)

  // 把所有可用 Skill 注册为 / 命令（过滤退役、被取代或不兼容的条目）
  for (const skill of skillRegistry.listAll()) {
    if (
      skill.metadata.userInvocable === false
      || !skill.writingSkill.compatible
      || skill.writingSkill.metadata.retired
      || skill.writingSkill.metadata.supersededBy?.length
    ) continue
    commands.push({
      name: skill.metadata.name,
      displayName: locale === 'en-US'
        ? (skill.writingSkill.metadata.displayName ?? skill.metadata.name)
        : (skill.metadata.displayName ?? skill.metadata.name),
      description: locale === 'en-US'
        ? skill.writingSkill.metadata.description
        : skill.metadata.description,
      source: 'skill',
      skill,
    })
  }

  return commands
}

/**
 * 模糊搜索 / 命令
 */
export function searchSlashCommands(query: string, locale: Locale = 'zh-CN'): SlashCommand[] {
  const q = query.toLowerCase()
  return getAllSlashCommands(locale).filter(cmd =>
    cmd.name.toLowerCase().includes(q) ||
    cmd.displayName.toLowerCase().includes(q) ||
    cmd.description.toLowerCase().includes(q)
  )
}

/**
 * 判断用户输入是否以 / 开头
 */
export function isSlashCommand(input: string): boolean {
  return input.trimStart().startsWith('/')
}

/**
 * 解析 / 命令
 */
export function parseSlashCommand(input: string, locale: Locale = 'zh-CN'): {
  command: SlashCommand | null
  args: string
} {
  const trimmed = input.trimStart()
  if (!trimmed.startsWith('/')) {
    return { command: null, args: '' }
  }

  const withoutSlash = trimmed.slice(1)
  const spaceIndex = withoutSlash.indexOf(' ')
  const cmdName = spaceIndex > -1 ? withoutSlash.slice(0, spaceIndex) : withoutSlash
  const args = spaceIndex > -1 ? withoutSlash.slice(spaceIndex + 1).trim() : ''

  const commands = getAllSlashCommands(locale)
  let command = commands.find(c => c.name === cmdName) ?? null
  let resolvedArgs = args

  if (!command) {
    // 兼容用户手输/粘贴中文 displayName（displayName 本身可能含空格，按最长前缀匹配）。
    const displayMatch = [...commands]
      .filter(c => c.displayName && (withoutSlash === c.displayName || withoutSlash.startsWith(`${c.displayName} `)))
      .sort((a, b) => b.displayName.length - a.displayName.length)[0]
    if (displayMatch) {
      command = displayMatch
      resolvedArgs = withoutSlash.slice(displayMatch.displayName.length).trim()
    }
  }

  return { command, args: resolvedArgs }
}

// ===== @ 提及管理 =====

/**
 * 获取所有可 @ 提及的目标
 */
export function getAllMentionTargets(locale: Locale = 'zh-CN'): MentionTarget[] {
  const text = (zhCN: string, enUS: string) => locale === 'en-US' ? enUS : zhCN
  return [
    { type: 'architecture', displayName: text('故事架构', 'Story architecture'), value: 'architecture' },
    { type: 'character', displayName: text('角色卡', 'Character cards'), value: 'characters' },
    { type: 'blueprint', displayName: text('章节蓝图', 'Chapter blueprints'), value: 'blueprints' },
    { type: 'knowledge', displayName: text('知识库', 'Knowledge base'), value: 'knowledge' },
    { type: 'chapter', displayName: text('当前章节', 'Current chapter'), value: 'current_chapter' },
    { type: 'file', displayName: text('项目文件', 'Project file'), value: 'file' },
  ]
}

/**
 * 模糊搜索 @ 提及目标
 */
export function searchMentionTargets(query: string, locale: Locale = 'zh-CN'): MentionTarget[] {
  const q = query.toLowerCase()
  return getAllMentionTargets(locale).filter(t =>
    t.displayName.toLowerCase().includes(q) ||
    t.value.toLowerCase().includes(q)
  )
}

/**
 * 解析输入中的 @ 提及
 */
export function parseMentions(input: string, locale: Locale = 'zh-CN'): ParsedMention[] {
  const mentions: ParsedMention[] = []
  const targets = getAllMentionTargets(locale)
  const candidates = targets
    .flatMap(target => [
      { label: target.displayName, target },
      ...(target.value !== target.displayName ? [{ label: target.value, target }] : []),
    ])
    .sort((left, right) => right.label.length - left.label.length)

  const boundary = (ch: string | undefined) => !ch || /[\s,，.。!！?？;；:：、)）\]】}」]/u.test(ch)
  let index = 0
  while (index < input.length) {
    if (input[index] !== '@') {
      index += 1
      continue
    }
    const rest = input.slice(index + 1)
    const matched = candidates.find(candidate => (
      rest.startsWith(candidate.label) && boundary(rest[candidate.label.length])
    ))
    if (matched) {
      const end = index + 1 + matched.label.length
      mentions.push({ target: matched.target, start: index, end })
      index = end
    } else {
      index += 1
    }
  }

  return mentions
}

/**
 * 将提及转换为 Tool 调用上下文
 * 返回需要预先调用的 Tool 名称和参数列表
 */
export function mentionsToToolCalls(
  mentions: ParsedMention[],
  options?: { activeChapterNumber?: number },
): Array<{
  toolName: string
  args: Record<string, unknown>
}> {
  const calls: Array<{ toolName: string; args: Record<string, unknown> }> = []
  for (const mention of mentions) {
    switch (mention.target.type) {
      case 'architecture':
        calls.push({ toolName: 'read_architecture', args: {} })
        break
      case 'character':
        calls.push({ toolName: 'read_characters', args: {} })
        break
      case 'blueprint':
        calls.push({
          toolName: 'read_blueprint',
          args: typeof options?.activeChapterNumber === 'number' && options.activeChapterNumber > 0
            ? { chapter_number: options.activeChapterNumber }
            : {},
        })
        break
      case 'chapter':
        if (typeof options?.activeChapterNumber === 'number' && options.activeChapterNumber > 0) {
          calls.push({
            toolName: 'read_drafts',
            args: { chapter_number: options.activeChapterNumber, draft_type: 'latest' },
          })
        } else {
          calls.push({ toolName: 'list_chapters', args: {} })
        }
        break
      case 'knowledge':
      case 'file':
        // @知识库 / @项目文件 无参数时不发起必然报错的空参调用，交由助手按用户正文语义自行带参检索。
        break
      default:
        calls.push({ toolName: 'read_project_state', args: {} })
        break
    }
  }
  return calls
}

export function unresolvedMentionHints(mentions: ParsedMention[], locale: Locale = 'zh-CN'): string[] {
  const hints: string[] = []
  for (const mention of mentions) {
    if (mention.target.type === 'knowledge') {
      hints.push(locale === 'en-US'
        ? 'User referenced @Knowledge base: call search_knowledge with specific keywords extracted from the prompt.'
        : '用户提及了 @知识库：请根据用户问题提取关键词后调用 search_knowledge。')
    } else if (mention.target.type === 'file') {
      hints.push(locale === 'en-US'
        ? 'User referenced @Project file: call read_file with the exact relative path or list_chapters if needed.'
        : '用户提及了 @项目文件：请根据用户提供的相对路径调用 read_file 读取文件内容。')
    }
  }
  return hints
}
