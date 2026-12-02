import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * `check-prompt-skills.mts` 的**失败路径**。
 *
 * 这个脚本以前从不设置退出码，所以它打印的 `!!` 与 CI 是否通过无关。这组用例
 * 逐个把产物改坏，确认它真的会失败、并且指出是哪一份。
 *
 * 两个实现细节值得留着：
 *
 * 1. 在**沙箱副本**上跑（脚本的 ROOT 相对 cwd），仓库里的产物一个字节不动。
 *    直接改仓库文件会让并行跑的其他用例读到残缺数据。
 * 2. 复制不用 `fs.cpSync(…, { recursive: true })`。本机（node v22.22.2）从 G: 往 C:
 *    递归 cpSync 会让进程**直接崩掉**（退出码 -1073740791 / 0xC0000409），
 *    崩在子进程里时 vitest 只报「Worker exited unexpectedly」，看不出真正原因。
 *    所以下面自己写递归复制；`install-prompt-skills.mjs` 里也早就因为类似问题绕开了 cpSync。
 */
const SCRIPT = path.resolve('scripts/prompt-assets/check-prompt-skills.mts')
const SOURCE_DATA = path.resolve('data/prompt-skills')
const sandboxes: string[] = []

afterEach(() => {
  for (const dir of sandboxes.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function copyTree(from: string, to: string): void {
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name)
    const target = path.join(to, entry.name)
    if (entry.isDirectory()) copyTree(source, target)
    else if (entry.isFile()) fs.copyFileSync(source, target)
  }
}

function sandbox(): string {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'check-prompt-skills-'))
  sandboxes.push(base)
  copyTree(SOURCE_DATA, path.join(base, 'data', 'prompt-skills'))
  return base
}

function runCheck(cwd: string) {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', SCRIPT], {
    encoding: 'utf8',
    cwd,
  })
  return { code: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

const skillFile = (cwd: string, id: string) =>
  path.join(cwd, 'data', 'prompt-skills', 'individual', id, 'SKILL.md')

const PARENT = 'asset-ms-beats-beats-e09bd6'
const VARIANT = 'asset-ms-beats-beats-e09bd6-mode-main'
const LOOSE = 'asset-tm-outline-arch'

describe('check-prompt-skills 的退出码', () => {
  it('正常状态 exit 0，并给出关键结论', () => {
    const { code, out } = runCheck(sandbox())
    expect(code).toBe(0)
    expect(out).toContain('三者恰好覆盖全部文件')
    expect(out).toContain('账本对齐')
    expect(out).toContain('全部显式声明')
    expect(out).toContain('全部检查通过')
  })

  it('删掉一份 kind: → exit 1，并指出文件', () => {
    const cwd = sandbox()
    const file = skillFile(cwd, PARENT)
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^kind: guidance\n/m, ''), 'utf8')

    const { code, out } = runCheck(cwd)
    expect(code).toBe(1)
    expect(out).toContain('没写 kind')
    expect(out).toContain(PARENT)
  })

  it('把 applies_to 改错一个字母 → exit 1，指出文件与账本不一致', () => {
    const cwd = sandbox()
    const file = skillFile(cwd, PARENT)
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(
      'applies_to: [chapter-blueprint-directory]',
      'applies_to: [chapter-blueprint-directorie]',
    ), 'utf8')

    const { code, out } = runCheck(cwd)
    expect(code).toBe(1)
    expect(out).toContain('与 index.json 不一致')
    expect(out).toContain('applies_to')
  })

  it('删掉一份 SKILL.md → exit 1，指出账本有磁盘没有', () => {
    const cwd = sandbox()
    fs.rmSync(path.join(cwd, 'data', 'prompt-skills', 'individual', LOOSE, 'SKILL.md'))

    const { code, out } = runCheck(cwd)
    expect(code).toBe(1)
    expect(out).toContain('账本里有、磁盘上没有')
    expect(out).toContain(LOOSE)
  })

  it('删掉一条分支的 applies_to → 那一份被点出来', () => {
    const cwd = sandbox()
    const file = skillFile(cwd, VARIANT)
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^applies_to: .*\n/m, ''), 'utf8')

    const { code, out } = runCheck(cwd)
    expect(code).toBe(1)
    expect(out).toContain(VARIANT)
  })

  it('把 format 写成不认识的值 → exit 1，指出标签无法解析', () => {
    const cwd = sandbox()
    const file = skillFile(cwd, PARENT)
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^format: long$/m, 'format: Long-Form'), 'utf8')

    const { code, out } = runCheck(cwd)
    expect(code).toBe(1)
    expect(out).toContain('format')
    expect(out).toContain(PARENT)
  })

  it('仓库里的产物没有被这些用例改动', () => {
    expect(runCheck(path.resolve('.')).code).toBe(0)
  })

  it('注入点只在 index.json 出现、运行时清单没有 → exit 1', () => {
    // 这一条挡的是「改了一半」：构建脚本加了新注入点，但 src/shared 的
    // WRITING_SKILL_PURPOSES 没加。后果是注入函数认得它、绑定却永远写不进去。
    // `plot-outline:chapter` 就白改过一轮，界面显示已绑、生成时静默跳过。
    const cwd = sandbox()
    const file = path.join(cwd, 'data', 'prompt-skills', 'index.json')
    const index = JSON.parse(fs.readFileSync(file, 'utf8'))
    index.injectionPoints['sneaky-new-point'] = '只在账本里存在'
    index.injectionPointStages['sneaky-new-point'] = 'planning'
    fs.writeFileSync(file, JSON.stringify(index, null, 2), 'utf8')

    const { code, out } = runCheck(cwd)
    expect(code).toBe(1)
    expect(out).toContain('注入点清单不一致')
    expect(out).toContain('sneaky-new-point')
  })

  it('注入点缺阶段映射 → exit 1', () => {
    // 缺阶段会让设置页按阶段分组时落进「未分组」，安装脚本的统计也会退化成粗估。
    const cwd = sandbox()
    const file = path.join(cwd, 'data', 'prompt-skills', 'index.json')
    const index = JSON.parse(fs.readFileSync(file, 'utf8'))
    delete index.injectionPointStages['chapter-draft']
    fs.writeFileSync(file, JSON.stringify(index, null, 2), 'utf8')

    const { code, out } = runCheck(cwd)
    expect(code).toBe(1)
    expect(out).toContain('注入点没有阶段映射')
    expect(out).toContain('chapter-draft')
  })

  it('写回已弃用的 domain → exit 1', () => {
    // `domain` / `styles` / `mechanism` 全是 ingest 从正文关键词猜的，已从产物里拿掉。
    // 这条挡住「改回旧格式」：再写一次就失败，避免推断出来的标签悄悄回来。
    const cwd = sandbox()
    const file = skillFile(cwd, 'asset-tm-outline-arch')
    const raw = fs.readFileSync(file, 'utf8')
    expect(raw).not.toMatch(/^domain:/m)
    fs.writeFileSync(file, raw.replace(/^(format: .*)$/m, '$1\ndomain: 通用'), 'utf8')

    const { code, out } = runCheck(cwd)
    expect(code).toBe(1)
    expect(out).toContain('已弃用')
    expect(out).toContain('domain')
  })

  it('写回已弃用的 styles → exit 1', () => {
    const cwd = sandbox()
    const file = skillFile(cwd, 'asset-xfj-beats-beats')
    const raw = fs.readFileSync(file, 'utf8')
    expect(raw).not.toMatch(/^styles:/m)
    fs.writeFileSync(file, raw.replace(/^(format: .*)$/m, '$1\nstyles: [tomato]'), 'utf8')

    const { code, out } = runCheck(cwd)
    expect(code).toBe(1)
    expect(out).toContain('已弃用')
    expect(out).toContain('styles')
  })

  it('把同一份同时标成互斥和顺序 → exit 1', () => {
    // 互斥是「二选一」，顺序是「先后都跑」。同一份两样都占，说明分类打架了——
    // 界面会一边说「只能选一个」一边又说「按步骤走」，作者无从判断。
    const cwd = sandbox()
    const file = path.join(cwd, 'data', 'prompt-skills', 'index.json')
    const index = JSON.parse(fs.readFileSync(file, 'utf8'))
    const shared = index.slotMutex[0].options[0]
    index.sequentialPairs = [{ line: index.slotMutex[0].line, steps: [shared], note: '测试用' }]
    fs.writeFileSync(file, JSON.stringify(index, null, 2), 'utf8')

    const { code, out } = runCheck(cwd)
    expect(code).toBe(1)
    expect(out).toContain('同时被标成互斥和顺序')
  })
})
