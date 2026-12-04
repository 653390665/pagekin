import { describe, expect, it } from 'vitest'

/**
 * 守两道防线：
 *
 *   1. 替换前有确认 —— 界面读的名单和后端执行替换的名单必须是同一份
 *   2. 空值不抹掉正文 —— 库里已有的内容不能被「渲染层没读到」覆盖成空
 *
 * 这两条都来自真实事故：世界观写了 1400 多字，打开一看是 0，
 * 而系统没有任何一处留痕能说清是哪一步抹掉的。
 */

describe('替换名单只有一份，界面与后端读的是同一个', () => {
  it('成段叙述字段判为替换', async () => {
    const { generationReplacesField } = await import('../services/workflows/novel-config-expansion')
    for (const field of ['coreOutline', 'worldSetting', 'protagonistProfile', 'goldenFinger', 'writingStyle', 'bookSynopsis'] as const) {
      expect(generationReplacesField(field), `${field} 应判为替换`).toBe(true)
    }
  })

  it('可枚举条目判为追加', async () => {
    const { generationReplacesField } = await import('../services/workflows/novel-config-expansion')
    // 写作要求 4–8 条、配角多个档案、参考作品列表：替换会丢掉作者已确认的条目
    for (const field of ['globalGuidance', 'supportingCharacters', 'referenceWorks'] as const) {
      expect(generationReplacesField(field), `${field} 应判为追加`).toBe(false)
    }
  })

  it('生成命令没有自己另抄一份名单', async () => {
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const src = readFileSync(path.resolve(__dirname, '../services/workflows/commands/generate-field.command.ts'), 'utf8')
    // 名单定义在 novel-config-expansion.ts；命令里若又手写一遍 Set，
    // 界面和后端就可能各说一套（界面以为追加、后端其实替换）。
    expect(src).toContain('REPLACE_FIELDS')
    expect(src).not.toMatch(/const REPLACE_FIELDS = new Set<GeneratableField>\(\[/)
  })
})

describe('空值防线：不抹掉正文，但作者仍能清空', () => {
  it('主进程对叙述字段做空值检查', async () => {
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const src = readFileSync(path.resolve(__dirname, '../../electron/controllers/project-controller.ts'), 'utf8')
    // 这些字段被空字符串覆盖一次，作者的内容就没了
    for (const field of ['coreOutline', 'worldSetting', 'protagonistProfile', 'supportingCharacters', 'writingStyle']) {
      expect(src, `${field} 应在防线上`).toContain(`guarded('${field}'`)
    }
    // 作者主动清空必须能写进去，否则这一栏永远清不掉
    expect(src).toContain('cleared.has(field)')
  })

  it('渲染层把「作者主动清空」的字段传下去', async () => {
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const src = readFileSync(path.resolve(__dirname, '../stores/project-store.ts'), 'utf8')
    expect(src).toContain('clearedConfigFields(project.path, plainData.novelConfig)')
  })
})
