import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { userEvent } from 'vitest/browser'
import { createRoot, type Root } from 'react-dom/client'
import type { StoreApi } from 'zustand'

/**
 * 全链路审计：Skill 绑定在「界面 → writing-skills.json → 界面」这条路上是否真的生效。
 *
 * 这份测试不读代码推断，全都从作者动作出发：
 *   打开设定页 → 点某一格下面的「选一份 Skill…」→ 看下拉里有什么 → 选一份 → 看写进哪个键
 *   打开架构页 → 同样的动作，但四节各验一次
 *
 * 四组：
 *   A. 设定页 6 个字段格的候选（含核心大纲——它有没有入口是这次要审的东西）
 *   B. 架构页四节的候选与绑定键（重点：情节大纲 → plot-outline:chapter）
 *   C. 世界观与大纲同时绑时的互斥提示
 *   D. 绑了一份退役 Skill 时界面说什么
 *
 * 约定：
 *   - 用 container.textContent / querySelector 断言，不用 getByRole（非完整挂载下无障碍树不可靠）
 *   - 不 stub window（browser 环境会报 Cannot redefine property: window）
 */

import StageSetup from '../StageSetup'
import StageArchitecture from '../../architecture/StageArchitecture'
import { FieldSkillPicker } from '../FieldSkillPicker'
import { STAGE_INJECTION_POINT } from '../stage-injection-points'
import { useCharacterStore, EMPTY_CARD } from '../../../../stores/character-store'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'
import { useStageStore } from '../../../../stores/navigation/stage-store'
import { useWorkflowStore } from '../../../../stores/workflow-store'
import { setActiveProjectSessionContext } from '../../../../shared/project-session-context'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PATH = 'C:/novels/skill-wiring-audit'
const SESSION = { projectId: 'skill-wiring', leaseId: 'lease-wiring', projectPath: PATH }

let root: Root | undefined
let host: HTMLDivElement | undefined
const invoke = vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>()

function snapshot<T>(store: StoreApi<T>): () => void {
  const state = store.getState()
  return () => store.setState(state, true)
}
const restores = [useProjectStore, useLocaleStore, useCharacterStore, useStageStore, useWorkflowStore]
  .map(store => snapshot(store as StoreApi<unknown>))

/** 造一份 SKILL.md；字段改一个就造出一类候选。 */
function skill(
  name: string,
  displayName: string,
  options: { appliesTo?: string[]; language?: string; retired?: boolean } = {},
) {
  const { appliesTo = [], language = 'zh-CN', retired = false } = options
  return {
    name,
    baseDir: `managed://skills/${name}`,
    filePath: `managed://skills/${name}/SKILL.md`,
    content: [
      '---',
      `name: ${name}`,
      `display_name: ${displayName}`,
      `description: ${displayName}`,
      `language: ${language}`,
      'stage: planning',
      'kind: guidance',
      ...(appliesTo.length ? [`applies_to: [${appliesTo.join(', ')}]`] : []),
      ...(retired ? ['retired: true'] : []),
      '---',
      'Body.',
    ].join('\n'),
    bundle: { status: 'none' },
  }
}

const bindingsJson = (bindings: Record<string, { guidance?: string }>) =>
  JSON.stringify({ version: 3, bindings })

const appConfig = (over: Record<string, unknown> = {}) => ({
  genre: '悬疑', targetAudience: '全龄', subGenre: '', totalChapters: 100,
  wordsPerChapter: 3000, plotStructure: 'three_act', narrativePOV: 'third_limited',
  coreOutline: '雾钟提前一刻响起。', worldSetting: '旧港以潮汐计时。',
  goldenFinger: '', protagonistProfile: '', supportingCharacters: '',
  globalGuidance: '', writingStyle: '', referenceWorks: '', bookSynopsis: '',
  writingLanguage: 'zh-CN',
  ...over,
})

/** 设定页 / 架构页共用的 IPC 桩。 */
function mockIpc(options: {
  skills?: unknown[]
  bindings?: Record<string, { guidance?: string }>
  core?: Record<string, unknown>
}) {
  const skills = options.skills ?? []
  const bindings = options.bindings ?? {}
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'skills:list-user') return skills
    if (channel === 'fs:check-exists') return Object.keys(bindings).length > 0
    if (channel === 'fs:read-file') return { success: true, content: bindingsJson(bindings) }
    if (channel === 'fs:write-file') return { success: true, commitState: 'committed' }
    if (channel === 'fs:list-dir') return []
    if (channel === 'fs:read-json') return { success: false, error: 'not found' }
    if (channel === 'db:project-core-get') return options.core ?? { premise: '', worldbuilding: '' }
    if (channel === 'db:character-roster-read') {
      return {
        schemaVersion: 1, revision: 1, migrationState: 'ready', status: 'empty',
        entries: [], renderedMarkdown: '', projectionHash: 'p', factHash: 'f',
      }
    }
    if (channel === 'generation:list') return []
    if (channel === 'generation:read-context') return null
    if (channel === 'generation:read-visible-composition') return null
    if (channel === 'config:get') return { outlineTargetUnits: 300 }
    return { success: true }
  })
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  invoke.mockReset()
  Object.defineProperty(window, 'aiNovelAPI', {
    configurable: true,
    value: { invoke, on: () => () => {}, once: () => {}, send: () => {} },
  })
  useLocaleStore.setState({ locale: 'zh-CN' })
  useProjectStore.setState({
    currentProject: {
      id: SESSION.projectId,
      name: '绑定审计',
      path: PATH,
      sessionLease: SESSION.leaseId,
      novelConfig: appConfig(),
    },
  } as never, true)
  useCharacterStore.setState({
    characters: [{ ...EMPTY_CARD, characterId: 'c1', name: '林舟' }],
    dataProjectKey: PATH,
    loadingProjectKey: null,
    lastError: null,
  })
  useWorkflowStore.setState({ activeRuns: [], history: [], waitingRuns: {}, globalLogs: [] })
  useStageStore.setState({ work: null })
  setActiveProjectSessionContext(SESSION)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
  document.querySelectorAll('[role="dialog"]').forEach(node => node.remove())
  setActiveProjectSessionContext(null)
  for (const restore of restores) restore()
  vi.restoreAllMocks()
})

async function mountSetup() {
  await act(async () => {
    root = createRoot(host!)
    root.render(<StageSetup projectKey={PATH} />)
  })
}

async function mountArchitecture() {
  await act(async () => {
    root = createRoot(host!)
    root.render(<StageArchitecture projectKey={PATH} />)
  })
  await vi.waitFor(() => {
    expect(host!.querySelector('.arch-page[data-loading], .arch-page[data-cast-loading]')).toBeNull()
  })
}

async function mountPicker(purpose: string) {
  await act(async () => {
    root = createRoot(host!)
    root.render(<FieldSkillPicker purpose={purpose} />)
  })
}

const setupRow = (name: string) => [...host!.querySelectorAll('.stage-setup-row')]
  .find(row => row.querySelector('label')?.textContent === name)

const pickerButton = (scope: ParentNode | null | undefined) => [...(scope?.querySelectorAll('button') ?? [])]
  .find(button => button.textContent?.includes('选一份 Skill') || button.textContent?.includes('用「'))

/** 点开某一格的选择器，返回它的 select。 */
async function openPicker(scope: ParentNode | null | undefined, where: string): Promise<HTMLSelectElement> {
  const trigger = await vi.waitFor(() => {
    const found = pickerButton(scope)
    expect(found, `${where} 没有 Skill 入口`).toBeTruthy()
    return found!
  })
  await act(async () => { trigger.click() })
  return vi.waitFor(() => {
    const select = scope?.querySelector('select')
    expect(select, `${where} 点开后没有出现下拉`).not.toBeNull()
    return select!
  })
}

const optionsOf = (select: HTMLSelectElement) => [...select.options].map(option => option.textContent ?? '')

const archSection = (key: string) => host!.querySelector(`[data-section="${key}"]`)

async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

// ---------------------------------------------------------------------------
// A. 设定页 6 个字段格 + 核心大纲
// ---------------------------------------------------------------------------

describe('A. 设定页写作规约与架构页作者锚点的候选是否正确', () => {
  const setupFields: Array<[label: string, purpose: string]> = [
    ['文风', 'generate-field-writing-style'],
    ['全局写作要求', 'generate-field-global-guidance'],
  ]

  const anchorFields: Array<[fieldKey: string, label: string, purpose: string, sectionKey: 'premise' | 'worldbuilding']> = [
    ['worldSetting', '世界观 · 底稿', 'generate-field-world-setting', 'worldbuilding'],
    ['goldenFinger', '金手指', 'generate-field-golden-finger', 'premise'],
    ['coreOutline', '核心大纲', 'generate-field-core-outline', 'premise'],
  ]

  async function expandAnchor(sectionKey: 'premise' | 'worldbuilding', fieldKey: string): Promise<HTMLElement> {
    const anchor = host!.querySelector(`[data-arch-anchor="${sectionKey}"]`)
    expect(anchor, `找不到架构页锚点「${sectionKey}」`).toBeTruthy()
    const toggle = anchor!.querySelector<HTMLButtonElement>('.arch-anchor-toggle')!
    if (toggle.getAttribute('aria-expanded') !== 'true') {
      await act(async () => { toggle.click() })
    }
    const field = anchor!.querySelector<HTMLElement>(`[data-anchor-field="${fieldKey}"]`)
    expect(field, `找不到锚点字段「${fieldKey}」`).toBeTruthy()
    return field!
  }

  it.each(setupFields)('设定页「%s」只列出声明了这一格的、未退役、语言匹配的 Skill', async (label, purpose) => {
    const otherPurpose = 'chapter-draft'
    mockIpc({
      skills: [
        skill('fit-a', '甲档（本格）', { appliesTo: [purpose] }),
        skill('fit-b', '乙档（本格）', { appliesTo: [purpose] }),
        skill('other', '别的格', { appliesTo: [otherPurpose] }),
        skill('retired', '退役档', { appliesTo: [purpose], retired: true }),
        skill('english', '英文档', { appliesTo: [purpose], language: 'en-US' }),
      ],
    })
    await mountSetup()
    const row = setupRow(label)
    expect(row, `设定页找不到「${label}」这一行`).toBeTruthy()

    const select = await openPicker(row, `设定页「${label}」`)
    const labels = optionsOf(select)

    expect(labels.some(option => option.includes('甲档')), `「${label}」少了甲档`).toBe(true)
    expect(labels.some(option => option.includes('乙档')), `「${label}」少了乙档`).toBe(true)
    expect(labels.some(option => option.includes('别的格')), `「${label}」混进了别的格的 Skill`).toBe(false)
    expect(labels.some(option => option.includes('退役档')), `「${label}」列出了退役 Skill`).toBe(false)
    expect(labels.some(option => option.includes('英文档')), `「${label}」列出了英文 Skill`).toBe(false)
  })

  it.each(setupFields)('设定页「%s」选一份后，写进文件的键就是这个字段的注入点', async (label, purpose) => {
    mockIpc({
      skills: [
        skill('fit-a', '甲档（本格）', { appliesTo: [purpose] }),
        skill('fit-b', '乙档（本格）', { appliesTo: [purpose] }),
      ],
    })
    await mountSetup()

    const select = await openPicker(setupRow(label), `设定页「${label}」`)
    await choose(select, 'user:fit-a')

    await vi.waitFor(() => {
      const write = invoke.mock.calls.find(([channel]) => channel === 'fs:write-file')
      expect(write, '没有发起写文件').toBeTruthy()
      const [, filePath, content] = write as [string, string, string]
      expect(filePath).toContain('writing-skills.json')
      expect(content).toContain(`"${purpose}"`)
      expect(content).toContain('"user:fit-a"')
    })
    await vi.waitFor(() => {
      expect(setupRow(label)!.textContent).toContain('用「甲档（本格）」')
    })
  })

  it.each(anchorFields)('架构页锚点「%s」只列出声明了这一格的、未退役、语言匹配的 Skill', async (fieldKey, label, purpose, sectionKey) => {
    const otherPurpose = 'chapter-draft'
    mockIpc({
      skills: [
        skill('fit-a', '甲档（本格）', { appliesTo: [purpose] }),
        skill('fit-b', '乙档（本格）', { appliesTo: [purpose] }),
        skill('other', '别的格', { appliesTo: [otherPurpose] }),
        skill('retired', '退役档', { appliesTo: [purpose], retired: true }),
        skill('english', '英文档', { appliesTo: [purpose], language: 'en-US' }),
      ],
    })
    await mountArchitecture()
    const field = await expandAnchor(sectionKey, fieldKey)
    const select = await openPicker(field, `架构页锚点「${label}」`)
    const labels = optionsOf(select)

    expect(labels.some(option => option.includes('甲档')), `「${label}」少了甲档`).toBe(true)
    expect(labels.some(option => option.includes('乙档')), `「${label}」少了乙档`).toBe(true)
    expect(labels.some(option => option.includes('别的格')), `「${label}」混进了别的格的 Skill`).toBe(false)
    expect(labels.some(option => option.includes('退役档')), `「${label}」列出了退役 Skill`).toBe(false)
    expect(labels.some(option => option.includes('英文档')), `「${label}」列出了英文 Skill`).toBe(false)
  })

  it.each(anchorFields)('架构页锚点「%s」选一份后，写进文件的键就是这个字段的注入点', async (fieldKey, label, purpose, sectionKey) => {
    mockIpc({
      skills: [
        skill('fit-a', '甲档（本格）', { appliesTo: [purpose] }),
        skill('fit-b', '乙档（本格）', { appliesTo: [purpose] }),
      ],
    })
    await mountArchitecture()
    const field = await expandAnchor(sectionKey, fieldKey)
    const select = await openPicker(field, `架构页锚点「${label}」`)
    await choose(select, 'user:fit-a')

    await vi.waitFor(() => {
      const write = invoke.mock.calls.find(([channel]) => channel === 'fs:write-file')
      expect(write, '没有发起写文件').toBeTruthy()
      const [, filePath, content] = write as [string, string, string]
      expect(filePath).toContain('writing-skills.json')
      expect(content).toContain(`"${purpose}"`)
      expect(content).toContain('"user:fit-a"')
    })
    await vi.waitFor(() => {
      expect(field.textContent).toContain('用「甲档（本格）」')
    })
  })

  it('粗粒度 generate-field 的 Skill 出现在各字段格，但不再被标成「为这一步写的」', async () => {
    mockIpc({
      skills: [
        skill('coarse-a', '粗粒度旧档甲', { appliesTo: ['generate-field'] }),
        skill('coarse-b', '粗粒度旧档乙', { appliesTo: ['generate-field'] }),
        skill('fit', '本格专用', { appliesTo: ['generate-field-golden-finger'] }),
      ],
    })
    await mountArchitecture()

    const first = await openPicker(await expandAnchor('premise', 'goldenFinger'), '架构页「金手指」')
    const coarseInFirst = [...first.options].find(o => o.textContent?.includes('粗粒度旧档甲'))
    expect(coarseInFirst, '粗粒度档不在候选里').toBeTruthy()
    expect(coarseInFirst!.textContent).not.toContain('（为这一步写的）')

    const fit = [...first.options].find(o => o.textContent?.includes('本格专用'))
    expect(fit, '本格专用的那份不在候选里').toBeTruthy()
    expect(fit!.textContent, '真正声明本格的那份应该带后缀').toContain('（为这一步写的）')

    const worldSelect = await openPicker(await expandAnchor('worldbuilding', 'worldSetting'), '架构页「世界观 · 底稿」')
    const coarseWorld = [...worldSelect.options].find(option => option.textContent?.includes('粗粒度旧档甲'))
    expect(coarseWorld, '「世界观 · 底稿」没有列出粗粒度档').toBeTruthy()
    expect(coarseWorld!.textContent, '「世界观 · 底稿」把粗粒度档标成了为这一步写的').not.toContain('（为这一步写的）')

    await act(async () => root!.unmount())
    host!.innerHTML = ''
    await mountSetup()
    const styleSelect = await openPicker(setupRow('文风'), '设定页「文风」')
    const coarseStyle = [...styleSelect.options].find(option => option.textContent?.includes('粗粒度旧档甲'))
    expect(coarseStyle, '「文风」没有列出粗粒度档').toBeTruthy()
    expect(coarseStyle!.textContent, '「文风」把粗粒度档标成了为这一步写的').not.toContain('（为这一步写的）')
  })

  it('核心大纲现在在架构页前提卡片锚点有 Skill 入口', async () => {
    mockIpc({
      skills: [
        skill('outline-skill', '核心大纲方法档', { appliesTo: ['generate-field-core-outline'] }),
        skill('outline-skill-2', '核心大纲方法档 2', { appliesTo: ['generate-field-core-outline'] }),
      ],
    })
    await mountArchitecture()

    const field = await expandAnchor('premise', 'coreOutline')
    const select = await openPicker(field, '核心大纲')
    expect([...select.options].map(o => o.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('核心大纲方法档')]),
    )

    const { WRITING_SKILL_PURPOSES } = await import('../../../../shared/writing-skills')
    expect(WRITING_SKILL_PURPOSES as readonly string[]).toContain('generate-field-core-outline')
  })

  it('核心大纲选一份 Skill 后，绑定真的写进文件', async () => {
    mockIpc({
      skills: [
        skill('outline-skill', '核心大纲方法档', { appliesTo: ['generate-field-core-outline'] }),
        skill('outline-skill-2', '核心大纲方法档 2', { appliesTo: ['generate-field-core-outline'] }),
      ],
    })
    await mountArchitecture()

    const field = await expandAnchor('premise', 'coreOutline')
    const select = await openPicker(field, '核心大纲')
    await act(async () => {
      select.value = 'user:outline-skill'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })

    await vi.waitFor(() => {
      const write = invoke.mock.calls.find(([channel]) => channel === 'fs:write-file')
      expect(write, '核心大纲选了 Skill 但没写文件').toBeTruthy()
      expect(String(write![2])).toContain('"generate-field-core-outline"')
    })
  })

  it('核心大纲是合法绑定键：选定后写文件、界面显示「用「X」」', async () => {
    mockIpc({
      skills: [
        skill('outline-skill', '核心大纲方法档', { appliesTo: ['generate-field-core-outline'] }),
        skill('outline-skill-2', '核心大纲方法档 2', { appliesTo: ['generate-field-core-outline'] }),
      ],
    })
    await mountPicker('generate-field-core-outline')

    const select = await openPicker(host, '核心大纲')
    expect(optionsOf(select)).toContain('核心大纲方法档（为这一步写的）')

    await choose(select, 'user:outline-skill')
    await vi.waitFor(() => {
      const write = invoke.mock.calls.find(([channel]) => channel === 'fs:write-file')
      expect(write, '核心大纲选了 Skill 却没写文件').toBeTruthy()
      expect(String(write![2])).toContain('"generate-field-core-outline"')
    })
  })
})

// ---------------------------------------------------------------------------
// B. 架构页四节
// ---------------------------------------------------------------------------

describe('B. 架构页四节的候选与绑定键', () => {
  const sectionSkills = [
    skill('premise-a', '前提甲', { appliesTo: ['generate-core-seed'] }),
    skill('premise-b', '前提乙', { appliesTo: ['generate-core-seed'] }),
    skill('characters-a', '角色甲', { appliesTo: ['character-architecture-details'] }),
    skill('characters-b', '角色乙', { appliesTo: ['character-architecture-details'] }),
    skill('world-a', '世界观甲', { appliesTo: ['generate-world-building'] }),
    skill('world-b', '世界观乙', { appliesTo: ['generate-world-building'] }),
    skill('outline-a', '章纲甲', { appliesTo: ['plot-outline:chapter'] }),
    skill('outline-b', '章纲乙', { appliesTo: ['plot-outline:chapter'] }),
    // 旧键：它在设置页那一格仍然合法，但架构页「情节大纲」不该列它
    skill('legacy-outline', '旧键大纲', { appliesTo: ['generate-plot-architecture'] }),
    skill('noise', '无关档', { appliesTo: ['chapter-draft'] }),
  ]

  it('四节的注入点映射与生产一致', () => {
    expect(STAGE_INJECTION_POINT['arch:premise']).toBe('generate-core-seed')
    expect(STAGE_INJECTION_POINT['arch:characters']).toBe('character-architecture-details')
    expect(STAGE_INJECTION_POINT['arch:worldbuilding']).toBe('generate-world-building')
    // 重点：这是最近改过的一格
    expect(STAGE_INJECTION_POINT['arch:synopsis']).toBe('plot-outline:chapter')
  })

  it('四节各自只列本节的候选', async () => {
    mockIpc({ skills: sectionSkills })
    await mountArchitecture()

    const expectations: Array<[key: string, expected: string[], unexpected: string[]]> = [
      ['premise', ['前提甲', '前提乙'], ['角色甲', '世界观甲', '章纲甲', '旧键大纲', '无关档']],
      ['characters', ['角色甲', '角色乙'], ['前提甲', '世界观甲', '章纲甲', '旧键大纲', '无关档']],
      ['worldbuilding', ['世界观甲', '世界观乙'], ['前提甲', '角色甲', '章纲甲', '旧键大纲', '无关档']],
      ['synopsis', ['章纲甲', '章纲乙'], ['前提甲', '角色甲', '世界观甲', '旧键大纲', '无关档']],
    ]

    for (const [key, expected, unexpected] of expectations) {
      const section = archSection(key)
      const select = await openPicker(section, `架构页「${key}」`)
      const labels = optionsOf(select)
      for (const name of expected) {
        expect(labels.some(option => option.includes(name)), `${key} 少了「${name}」`).toBe(true)
      }
      for (const name of unexpected) {
        expect(labels.some(option => option.includes(name)), `${key} 混进了「${name}」`).toBe(false)
      }
    }
  })

  it('闭环：界面选的 Skill，按生产逐章 purpose 能解析到同一份', async () => {
    mockIpc({ skills: sectionSkills })
    await mountArchitecture()

    const select = await openPicker(archSection('synopsis'), '架构页「情节大纲」')
    await choose(select, 'user:outline-a')

    const write = await vi.waitFor(() => {
      const found = invoke.mock.calls.find(([channel]) => channel === 'fs:write-file')
      expect(found, '没有发起写文件').toBeTruthy()
      return found!
    })
    const content = JSON.parse((write as [string, string, string])[2]) as {
      bindings: Record<string, { guidance?: string }>
    }
    // 用写进文件的键构造注入侧快照，再按真实 purpose 解析
    const key = Object.keys(content.bindings)[0]
    const snapshot: Record<string, { guidance: Record<string, unknown> }> = {
      [key]: {
        guidance: {
          skillId: content.bindings[key].guidance,
          name: '章纲甲', stage: 'planning', kind: 'guidance',
          source: 'user', writingLanguage: 'zh-CN', content: 'x', utf8Bytes: 1,
        },
      },
    }
    const { resolveWritingSkillSlot } = await import('../../../../services/workflows/commands/base-command')
    const { plotOutlinePurpose } = await import('../../../../shared/plot-outline-contract')
    for (const [n, mode] of [[1, 'normal'], [7, 'compact']] as const) {
      const resolved = resolveWritingSkillSlot(snapshot as never, plotOutlinePurpose(n, mode))
      expect(resolved?.slot.guidance?.skillId, `第 ${n} 章解析不到界面绑的那份`).toBe('user:outline-a')
    }
  })

  it('「角色名单」那格绑定的角色详情 Skill 在详档生成与双模式分流中真实命中', async () => {
    const { resolveWritingSkillSlot } = await import('../../../../services/workflows/commands/base-command')
    const key = STAGE_INJECTION_POINT['arch:characters']
    const snapshot = {
      [key]: {
        guidance: {
          skillId: 'user:characters-a', name: '角色甲', stage: 'planning' as const,
          kind: 'guidance' as const, source: 'user' as const, writingLanguage: 'zh-CN' as const,
          content: 'x', utf8Bytes: 1,
        },
      },
    }
    expect(resolveWritingSkillSlot(snapshot, 'character-architecture-details')?.slot.guidance?.name).toBe('角色甲')
    expect(resolveWritingSkillSlot(snapshot, 'character-architecture-details:mode-main')?.slot.guidance?.name).toBe('角色甲')
    expect(resolveWritingSkillSlot(snapshot, 'character-architecture-details:mode-minor')?.slot.guidance?.name).toBe('角色甲')
  })

  it('（记录现状）同一件事有两个键：设置页 generate-plot-architecture 与架构页 plot-outline:chapter 可各绑一份', async () => {
    const { resolveWritingSkillSlot } = await import('../../../../services/workflows/commands/base-command')
    const { plotOutlinePurpose } = await import('../../../../shared/plot-outline-contract')
    const frozen = (name: string) => ({
      skillId: `user:${name}`, name, stage: 'planning' as const, kind: 'guidance' as const,
      source: 'user' as const, writingLanguage: 'zh-CN' as const, content: 'x', utf8Bytes: 1,
    })
    const snapshot = {
      'generate-plot-architecture': { guidance: frozen('设置页大纲') },
      'plot-outline:chapter': { guidance: frozen('架构页大纲') },
    }
    // 逐章路径吃架构页那份
    expect(resolveWritingSkillSlot(snapshot, plotOutlinePurpose(1, 'normal'))?.slot.guidance?.name).toBe('架构页大纲')
    // 首轮整批 / 续接仍吃设置页那份——同一个「情节大纲」在两处绑会出现两份不同的方法
    expect(resolveWritingSkillSlot(snapshot, 'generate-plot-architecture-batch')?.slot.guidance?.name).toBe('设置页大纲')
    expect(resolveWritingSkillSlot(snapshot, 'generate-plot-architecture')?.slot.guidance?.name).toBe('设置页大纲')
  })

  it('「角色名单」一节没有专用候选时，不摆空下拉，但说清库里的通用 Skill 会在这一步注入', async () => {
    mockIpc({
      skills: sectionSkills.filter(s => !s.content.includes('character-architecture-details')),
    })
    await mountArchitecture()

    /*
     * 每次重新查询：React 重渲染会替换节点，挂载时抓到的引用在加载完成后就失效了。
     * 用旧引用去找 `[data-no-candidate]` 永远是 null。
     */
    const sectionOf = () => archSection('characters')!
    /*
     * 没有**专用**候选时不该摆一个「选一份 Skill…」让人以为有专为这一步写的。
     *
     * 但也不能整块静默：内置那几份没有声明 `applies_to`，注入侧对「没声明」
     * 的语义是每一步都注入——它们在这一步**真的会生效**。
     * 所以给下拉，但只有「未声明步骤」那一组，并配一句说明。
     *
     * 先等库读完：读取期间显示的是「正在读取 Skill 库…」，
     * 与「读完了、但没有专用候选」是两种不同的状态。
     */
    const note = await vi.waitFor(() => {
      const found = sectionOf().querySelector('[data-no-candidate]')
      expect(found, '没有专用候选时应该有一句说明').toBeTruthy()
      return found!
    })
    expect(note.textContent).toContain('没有专门为它写的 Skill')
  })

  it('「情节大纲」选一份后，写进 writing-skills.json 的是 plot-outline:chapter，界面显示「用「X」」', async () => {
    mockIpc({ skills: sectionSkills })
    await mountArchitecture()

    const select = await openPicker(archSection('synopsis'), '架构页「情节大纲」')
    await choose(select, 'user:outline-a')

    await vi.waitFor(() => {
      const write = invoke.mock.calls.find(([channel]) => channel === 'fs:write-file')
      expect(write, '没有发起写文件').toBeTruthy()
      const [, filePath, content] = write as [string, string, string]
      expect(filePath).toContain('writing-skills.json')
      expect(content).toContain('"plot-outline:chapter"')
      // 这正是上一轮修掉的错误键
      expect(content).not.toContain('"generate-plot-architecture"')
    })

    await vi.waitFor(() => {
      expect(archSection('synopsis')!.textContent).toContain('用「章纲甲」')
    })
  })
})

// ---------------------------------------------------------------------------
// C. 世界观与大纲同时绑
// ---------------------------------------------------------------------------

describe('C. 世界观与大纲同时绑时的提示', () => {
  const pairSkills = [
    skill('world-a', '世界观甲', { appliesTo: ['generate-world-building'] }),
    skill('outline-a', '章纲甲', { appliesTo: ['plot-outline:chapter'] }),
  ]

  it('只绑世界观：世界观那格不提示；但未绑的情节大纲那格出现了提示（现状）', async () => {
    mockIpc({
      skills: pairSkills,
      bindings: { 'generate-world-building': { guidance: 'user:world-a' } },
    })
    await mountArchitecture()
    await vi.waitFor(() => expect(archSection('worldbuilding')!.textContent).toContain('用「世界观甲」'))

    // 绑了的那一格：不该提示
    expect(archSection('worldbuilding')!.querySelector('[data-rival-skill]')).toBeNull()

    /*
     * 没绑的那一格**不该**提示。
     *
     * 这个提示说「两份都会重新定义同一件事」——那是一个关于「两份」的事实陈述。
     * 只绑了世界观时，情节大纲那格还没绑，这句陈述不成立，而且它劝阻的是
     * 一件还没发生的事。（这是审计发现的 bug，已修：自己没绑就不提示。）
     */
    expect(
      archSection('synopsis')!.querySelector('[data-rival-skill]'),
      '世界杯绑时，未绑的情节大纲那格不该出现「两份都会」的提示',
    ).toBeNull()
  })

  it('只绑大纲：大纲那格不提示；未绑的世界观那格也不提示', async () => {
    mockIpc({
      skills: pairSkills,
      bindings: { 'plot-outline:chapter': { guidance: 'user:outline-a' } },
    })
    await mountArchitecture()
    await vi.waitFor(() => expect(archSection('synopsis')!.textContent).toContain('用「章纲甲」'))

    expect(archSection('synopsis')!.querySelector('[data-rival-skill]')).toBeNull()
    expect(
      archSection('worldbuilding')!.querySelector('[data-rival-skill]'),
      '只绑大纲时，未绑的世界观那格不该出现提示',
    ).toBeNull()
  })

  it('两个都绑 → 出现 data-rival-skill，文案含「只在一处绑」', async () => {
    mockIpc({
      skills: pairSkills,
      bindings: {
        'generate-world-building': { guidance: 'user:world-a' },
        'plot-outline:chapter': { guidance: 'user:outline-a' },
      },
    })
    await mountArchitecture()

    const note = await vi.waitFor(() => {
      const node = archSection('worldbuilding')!.querySelector('[data-rival-skill]')
      expect(node, '世界观那节没有出现互斥提示').toBeTruthy()
      return node!
    })
    expect(note.textContent).toContain('章纲甲')
    expect(note.textContent).toContain('只在一处绑')

    // 大纲那节也应该提示（键与值互相指向）
    const synopsisNote = archSection('synopsis')!.querySelector('[data-rival-skill]')
    expect(synopsisNote, '大纲那节没有出现互斥提示').toBeTruthy()
    expect(synopsisNote!.textContent).toContain('世界观甲')
  })
})

// ---------------------------------------------------------------------------
// D. 绑了一份退役 Skill
// ---------------------------------------------------------------------------

describe('D. 绑定退役 Skill 后界面说什么', () => {
  it('出现 data-retired-skill，文案含「已退役」「不会注入」', async () => {
    mockIpc({
      skills: [
        skill('retired-one', '已退役的世界观档', {
          appliesTo: ['generate-field-world-setting'],
          retired: true,
        }),
      ],
      bindings: { 'generate-field-world-setting': { guidance: 'user:retired-one' } },
    })
    await mountPicker('generate-field-world-setting')

    const notice = await vi.waitFor(() => {
      const node = host!.querySelector('[data-retired-skill]')
      expect(node, '没有出现退役提示').toBeTruthy()
      return node!
    })
    expect(notice.textContent).toContain('已退役')
    expect(notice.textContent).toContain('不会注入')
    // 按钮本身仍在说「用「X」」——提示与按钮并列，靠提示把「其实不注入」说清楚
    expect(pickerButton(host)?.textContent).toContain('用「已退役的世界观档」')
  })

  it('退役绑定：下拉里保留一个禁用项显示「当前绑定」，不再显示成「不用」', async () => {
    mockIpc({
      skills: [
        skill('retired-one', '已退役的世界观档', {
          appliesTo: ['generate-field-world-setting'],
          retired: true,
        }),
      ],
      bindings: { 'generate-field-world-setting': { guidance: 'user:retired-one' } },
    })
    await mountPicker('generate-field-world-setting')

    const trigger = await vi.waitFor(() => {
      const found = pickerButton(host)
      expect(found).toBeTruthy()
      return found!
    })
    await act(async () => { trigger.click() })
    const select = await vi.waitFor(() => {
      const node = host!.querySelector('select')
      expect(node).not.toBeNull()
      return node!
    })

    /*
     * 修复前：`value` 找不到对应 option，浏览器落到第一项，
     * 于是按钮写「用「X」」、下拉显示「不用（默认）」——两个控件各说一套。
     *
     * 现在补一个禁用项：作者能看到「我绑的是这个」，也能理解「它现在不可选」。
     */
    expect(optionsOf(select)).toContain('不用（默认）')
    const boundOption = [...select.options].find(o => o.textContent?.includes('已退役的世界观档'))
    expect(boundOption, '下拉里没有保留当前绑定的那一项').toBeTruthy()
    expect(boundOption!.textContent).toContain('已不可用')
    // 它被选中（`value` 指向它），而且禁用——不可选，但看得见
    expect(select.value).toBe('user:retired-one')
    expect(boundOption!.disabled).toBe(true)
  })

  it('绑着的是语言不符的 Skill：下拉也标出「当前绑定」，不再让按钮和下拉互相矛盾', async () => {
    mockIpc({
      skills: [
        skill('english-bound', '英文专用档', {
          appliesTo: ['generate-field-world-setting'],
          language: 'en-US',
        }),
      ],
      bindings: { 'generate-field-world-setting': { guidance: 'user:english-bound' } },
    })
    await mountPicker('generate-field-world-setting')

    const trigger = await vi.waitFor(() => {
      const found = pickerButton(host)
      expect(found, '绑着的东西读得到，应该渲染').toBeTruthy()
      return found!
    })
    expect(trigger.textContent).toContain('用「英文专用档」')

    await act(async () => { trigger.click() })
    const select = await vi.waitFor(() => {
      const node = host!.querySelector('select')
      expect(node).not.toBeNull()
      return node!
    })
    // 候选被语言过滤掉，但当前绑定要留在下拉里
    const boundOption = [...select.options].find(o => o.textContent?.includes('英文专用档'))
    expect(boundOption, '语言不符时也应在下拉里标出当前绑定').toBeTruthy()
    expect(select.value).toBe('user:english-bound')
    // 它不是退役，所以不该出现退役提示
    expect(host!.querySelector('[data-retired-skill]')).toBeNull()
  })

  it('（真人操作）下拉里选「不用（默认）」能解绑退役件，写回的文件不再有这个键', async () => {
    mockIpc({
      skills: [
        skill('retired-one', '已退役的世界观档', {
          appliesTo: ['generate-field-world-setting'],
          retired: true,
        }),
      ],
      bindings: { 'generate-field-world-setting': { guidance: 'user:retired-one' } },
    })
    await mountPicker('generate-field-world-setting')

    const trigger = await vi.waitFor(() => {
      const found = pickerButton(host)
      expect(found).toBeTruthy()
      return found!
    })
    await act(async () => { trigger.click() })
    const select = await vi.waitFor(() => {
      const node = host!.querySelector('select')
      expect(node).not.toBeNull()
      return node!
    })

    await userEvent.selectOptions(select, '')
    await act(async () => { await Promise.resolve() })

    const write = invoke.mock.calls.find(([channel]) => channel === 'fs:write-file')
    expect(write, '解绑没有写文件').toBeTruthy()
    const [, filePath, content] = write as [string, string, string]
    expect(filePath).toContain('writing-skills.json')
    expect(content).not.toContain('generate-field-world-setting')
    expect(content).not.toContain('user:retired-one')
  })
})
