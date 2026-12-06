import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 设定页的 Skill 绑定必须真的进到生成请求里。
 *
 * ## 守的是一个「静默无效」的形态
 *
 * `callLLM(..., { writingSkill: true })` 读的是 `context.writingSkills`，
 * 但设定页的 `generateField` 是直接 `cmd.execute(...)`，
 * 不经过 `runWorkflow` 里那次 `freezeWritingSkillsSnapshot`。
 *
 * 少了这个字段，界面上绑得好好的 Skill 在生成时会被安静地忽略——
 * 作者看到的只是「AI 生成的结果还是老样子」，没有任何报错。
 *
 * ## 为什么这份只能读源码
 *
 * 试过跑一遍（mock 冻结函数、挂载 hook、断言 context）。不行：
 * `generateField` 用动态 `import()` 懒加载命令类，vitest 的 `vi.mock`
 * 拦不住，替身根本没被调用。
 *
 * 所以退回到源码检查——但**不锁变量名**。原来的写法是找
 * `const writingSkills = await freezeWritingSkillsSnapshot(`，一个纯改名
 * （行为不变）就把它弄红了。现在只检查三件与行为有关的事：
 *
 *   1. 冻结调用存在，且冻结的 purpose 是这一格
 *   2. 冻结结果被赋给某个变量，且该变量出现在 `context` 对象里
 *   3. 冻结之后、执行之前，仍有一次会话校验
 *
 * 第 2 条是关键：它抓的是「冻结了但没传进去」或「传错变量」。
 * 这两种都不会报错，只会让 Skill 悄悄失效。
 */

const source = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8')

/** 取出 `generateField` 那个函数的函数体（从名字到下一个顶层 `}` 之间的粗切）。 */
function generateFieldBody(form: string): string {
  const start = form.indexOf('const generateField = async')
  expect(start, '找不到 generateField').toBeGreaterThan(-1)
  // 到下一个 `\n  },` 或 `\n  }` 收尾；这段函数不太可能嵌套同名结构
  const rest = form.slice(start)
  const end = rest.search(/\n  \}\n/)
  return end > 0 ? rest.slice(0, end) : rest.slice(0, 4000)
}

describe('设定单字段生成会带上 Skill 绑定', () => {
  const form = source('src/components/editor/use-novel-config-form.ts')

  it('generateField 里确实冻结了 Skill 快照', () => {
    const body = generateFieldBody(form)
    expect(body).toContain('freezeWritingSkillsSnapshot(')
    // 冻结的 purpose 必须是「这一格」，不能是笼统的 generate-field
    expect(body).toContain('generate-field-${fieldKey')
  })

  it('冻结结果真的被传进 context（不是只算出来就丢）', () => {
    const body = generateFieldBody(form)

    // 冻结结果赋给了哪个变量
    const assigned = /const\s+(\w+)\s*=\s*await\s+freezeWritingSkillsSnapshot\(/.exec(body)
    expect(assigned, '没有接住冻结结果').toBeTruthy()
    const variable = assigned![1]

    /*
     * 这个变量必须出现在 context 对象里。
     *
     * 两种情况都会在这里露馅：
     *   writingSkills,                        ← 简写，引用了外层同名变量（可能是空的）
     *   writingSkills: someOtherVariable,     ← 传错
     * 只有 `writingSkills: <冻结的那个变量>` 才通过。
     */
    expect(
      body.includes(`writingSkills: ${variable}`),
      `context 里没有把冻结结果 ${variable} 传给 writingSkills——`
        + '简写形式或传别的变量都会让 Skill 静默失效',
    ).toBe(true)
  })

  it('冻结之后、执行之前仍有一次会话校验', () => {
    const body = generateFieldBody(form)
    const frozen = body.indexOf('freezeWritingSkillsSnapshot(')
    const gated = body.indexOf('isProjectSessionCurrent(projectSession)', frozen)
    const execute = body.indexOf('cmd.execute({', frozen)
    expect(frozen).toBeGreaterThan(-1)
    // 切换项目后继续跑会写到别的作品
    expect(gated, '冻结之后没有重新校验会话').toBeGreaterThan(frozen)
    expect(execute, '冻结之后没有执行命令').toBeGreaterThan(gated)
  })

  it('命令真的会读 context.writingSkills（不是只读一个空对象）', () => {
    const command = source('src/services/workflows/commands/generate-field.command.ts')
    expect(command).toContain('writingSkill: true')
    expect(command).toContain('generate-field-')
  })

  it('注入函数的读取源就是 context.writingSkills', () => {
    const base = source('src/services/workflows/commands/base-command.ts')
    expect(base).toContain('resolveWritingSkillSlot(context.writingSkills')
  })
})
