import { describe, expect, it } from 'vitest'

import { inspectWritingSkillMarkdown } from '../writing-skills'

/**
 * hook 依赖判定只看「像路径」的写法。
 *
 * 原来的 `hooks?[/\\][^\s'")\s]+` 会把英文提示词里的
 * `**Core Hook/Key Element**` 这类标题当成文件依赖，导致整份 Skill 被拒装。
 * 这里锁定两边：真路径要拒，标题里的 Hook/ 不能误伤。
 */

const skill = (body: string) => inspectWritingSkillMarkdown(
  `---\nname: probe\ndescription: probe\nkind: guidance\nstage: drafting\n---\n${body}\n`,
)

describe('writing skill hook path detection', () => {
  it.each([
    'When done, run hooks/post-commit.sh.',
    'Install the hook at hooks/pre-commit.',
    '参考 hooks/notify.py 的实现。',
  ])('rejects a real hook path: %s', body => {
    expect(skill(body).reasons).toContain('hook-dependency')
  })

  it.each([
    '**Core Hook/Key Element**: [If user provided, use theirs; otherwise design your own]',
    '**Hook/Key Element**: the one-line pitch',
    '**Core Hook**/**Key Element** 二选一',
  ])('does not treat a heading as a hook file: %s', body => {
    expect(skill(body).reasons).not.toContain('hook-dependency')
    expect(skill(body).compatible).toBe(true)
  })
})
