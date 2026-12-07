import { ipc } from '../ipc-client'
import type { ProjectSessionContext } from '../../shared/ipc-channels'
import { DIR_PROMPTS } from '../../shared/project-paths'
import { promptLanguageText } from '../prompt-language'
import type { WritingLanguage } from '../../shared/writing-language'

/**
 * 读项目专属写作指导（`.ai-novel/prompts/*.md`）。
 *
 * ## 为什么要单独一个函数
 *
 * 这类指导原来只在**写稿**里读（`generate-draft.command.ts` 的私有方法）。
 * 修稿走的是另一条链路，从来没读过它：
 *
 *   作者在 `.ai-novel/prompts/style.md` 写「全书禁用第一人称」
 *   写稿遵守 → 修稿完全不遵守 → 修完稿又出现第一人称
 *
 * 作者会以为是「设定没保存」或「修稿坏了」，实际是两条链路读的东西不同。
 *
 * 现在写稿和修稿都调它，读的是同一批文件。
 *
 * 读失败返回空串：项目没有这个目录是常态，不该阻断任何生成。
 */
export async function readProjectPrompts(
  projectPath: string,
  projectSession: ProjectSessionContext,
  writingLanguage: WritingLanguage,
): Promise<string> {
  try {
    const files = await ipc.invokeWithProjectSession(
      projectSession,
      'fs:list-dir',
      `${projectPath}/${DIR_PROMPTS}`,
      projectPath,
    )
    const mdFiles = files.filter((f: { isDir: boolean; name: string }) => !f.isDir && f.name.endsWith('.md'))
    if (mdFiles.length === 0) return ''
    const parts: string[] = []
    for (const f of mdFiles) {
      const result = await ipc.invokeWithProjectSession(projectSession, 'fs:read-file', f.path, projectPath)
      if (result.success && result.content.trim()) {
        parts.push(promptLanguageText(
          writingLanguage,
          `## 项目专属指导（${f.name.replace(/\.md$/, '')}）\n${result.content.trim()}`,
          `## Project-specific guidance (${f.name.replace(/\.md$/, '')})\n${result.content.trim()}`,
        ))
      }
    }
    return parts.join('\n\n')
  } catch { return '' }
}

/**
 * 写稿和修稿共用的「合并后的写作指导」。
 *
 * 顺序：项目配置的 `globalGuidance` 在前，项目专属 prompts 在后。
 * 两者冲突时模型自己判断——这个顺序只是让「全局规则 → 局部补充」
 * 读起来有层次，不是优先级声明。
 */
export async function readMergedGuidance(
  projectPath: string,
  projectSession: ProjectSessionContext,
  writingLanguage: WritingLanguage,
  globalGuidance: string | null | undefined,
): Promise<string> {
  const projectPrompts = await readProjectPrompts(projectPath, projectSession, writingLanguage)
  return [
    globalGuidance?.trim() || '',
    projectPrompts,
  ].filter(Boolean).join('\n\n')
}
