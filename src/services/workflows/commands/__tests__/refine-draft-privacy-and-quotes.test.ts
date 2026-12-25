import { describe, expect, it } from 'vitest'
import { getBuiltinPromptTemplate } from '../../../prompt-templates'
import { readFileSync } from 'node:fs'
import path from 'node:path'

describe('Chinese revision prompts and direct refine privacy', () => {
  it('instructs Chinese refine_chapter and refine_from_review prompts to preserve Chinese quotation marks', () => {
    const refineChapter = getBuiltinPromptTemplate('refine_chapter', 'zh-CN')
    const refineFromReview = getBuiltinPromptTemplate('refine_from_review', 'zh-CN')

    expect(refineChapter).toBeDefined()
    expect(refineFromReview).toBeDefined()

    const chapterText = `${refineChapter?.content ?? ''}\n${refineChapter?.systemSuffix ?? ''}`
    const reviewText = `${refineFromReview?.content ?? ''}\n${refineFromReview?.systemSuffix ?? ''}`

    expect(chapterText).toContain('中文引号“”和‘’')
    expect(reviewText).toContain('中文引号“”和‘’')
  })

  it('does not pass local projectPath into ChapterPromptBuilder.withChapterInfo in RefineDraftCommand', () => {
    const sourcePath = path.resolve(__dirname, '../refine-draft.command.ts')
    const source = readFileSync(sourcePath, 'utf8')
    const chapterInfoBlock = source.slice(source.indexOf('.withChapterInfo('), source.indexOf('.withGlobalGuidance('))
    expect(chapterInfoBlock).not.toContain('projectPath')
  })
})
