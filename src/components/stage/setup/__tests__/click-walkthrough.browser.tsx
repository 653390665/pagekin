import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { userEvent } from 'vitest/browser'
import { createRoot, type Root } from 'react-dom/client'

/**
 * 模拟点击验证：这一轮所有改动的**用户可见结果**。
 *
 * 前面的测试大多按「单元」验证（函数返回什么、某段文案在不在）。
 * 这份不一样：它像作者一样操作——输入、点按钮、看界面变成什么样。
 *
 * 覆盖的六件事（都是这一轮改的）：
 *   1. 世界观骨架为空 + 架构已展开 → 说清「不是从这一栏展开的」
 *   2. 骨架非空 + 架构已展开 → 才说「已据此展开」
 *   3. 有内容时点「AI 生成」→ 先弹替换确认，而不是直接生成
 *   4. 替换确认点「取消」→ 什么都不发生
 *   5. 配角有内容时点生成 → 弹追加确认（不是静默叠加）
 *   6. 作品简介文案不再承诺不存在的去向
 */

import StageSetup from '../StageSetup'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const invoke = vi.fn()
let root: Root | undefined
let host: HTMLDivElement | undefined

const PATH = 'C:/novels/click-walkthrough'
const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()

function project(config: Record<string, unknown> = {}) {
  useProjectStore.setState({
    currentProject: {
      id: 'click-test',
      name: '点击验证',
      path: PATH,
      sessionLease: 'lease-click',
      novelConfig: {
        genre: '悬疑', targetAudience: '全龄', subGenre: '', totalChapters: 100,
        wordsPerChapter: 3000, plotStructure: 'three_act', narrativePOV: 'third_limited',
        coreOutline: '雾钟提前一刻响起。', worldSetting: '旧港以潮汐计时。',
        goldenFinger: '', protagonistProfile: '', supportingCharacters: '',
        globalGuidance: '', writingStyle: '', referenceWorks: '', bookSynopsis: '',
        writingLanguage: 'zh-CN',
        ...config,
      },
    },
  } as never)
}

function coreContents(premise: string, worldbuilding: string) {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'db:project-core-get') return { premise, worldbuilding }
    if (channel === 'skills:list-user') return []
    if (channel === 'fs:list-dir') return []
    if (channel === 'fs:check-exists') return false
    return { success: true }
  })
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  invoke.mockReset()
  Object.defineProperty(window, 'aiNovelAPI', {
    configurable: true,
    value: { invoke, on: () => () => {}, once: () => {}, send: () => {} },
  })
  useLocaleStore.getState().setLocale('zh-CN')
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
  // 清掉可能残留的 dialog
  document.querySelectorAll('[role="dialog"]').forEach(node => node.remove())
  useProjectStore.setState(originalProjectState, true)
  useLocaleStore.setState(originalLocaleState, true)
  vi.restoreAllMocks()
})

async function mount() {
  await act(async () => {
    root = createRoot(host!)
    root.render(<StageSetup projectKey={PATH} />)
  })
}

const sheetRow = (name: string) => [...host!.querySelectorAll('.stage-setup-row')]
  .find(row => row.querySelector('label')?.textContent === name)!

const buttonByName = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')]
  .find(button => (button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '') === label)

const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? ''
const dialogButton = (needle: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
  .find(button => button.textContent?.includes(needle))

describe('模拟点击：世界观骨架的两种状态', () => {
  it('骨架为空 + 架构已展开 → 提示不能说「据此展开」', async () => {
    project({ worldSetting: '' })
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mount()

    await vi.waitFor(() => expect(host!.querySelector('[data-arch-expanded]')).not.toBeNull())
    const row = sheetRow('世界观 · 骨架')
    // 作者看到的：这一栏标「未填」，但下面说完整版已存在
    expect(row.textContent).toContain('未填')
    expect(row.textContent).toContain('不是从这一栏展开的')
    // 而且骨架仍能输入
    const area = row.querySelector<HTMLTextAreaElement>('textarea')!
    expect(area.readOnly).toBe(false)
  })

  it('骨架非空 + 架构已展开 → 才说「已据此展开」，且能继续编辑', async () => {
    project({ worldSetting: '旧港以潮汐计时。' })
    coreContents('', '旧港的潮汐决定谁能出港。'.repeat(20))
    await mount()

    await vi.waitFor(() => expect(host!.querySelector('[data-arch-expanded]')).not.toBeNull())
    const row = sheetRow('世界观 · 骨架')
    expect(row.textContent).toContain('已据此展开')

    // 模拟作者真的改一个字
    const area = row.querySelector<HTMLTextAreaElement>('textarea')!
    await act(async () => {
      area.focus()
    })
    await userEvent.keyboard('{End}')
    await userEvent.keyboard('。')
    expect(useProjectStore.getState().currentProject?.novelConfig.worldSetting).toContain('旧港以潮汐计时。')
  })
})

describe('模拟点击：替换前必须确认', () => {
  it('点「AI 生成」→ 弹替换确认，列出字数和「原文不会保留」', async () => {
    project({ worldSetting: '旧港以潮汐计时。'.repeat(10) })
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())

    const label = 'AI 生成「世界观 · 骨架」'
    const button = buttonByName(label)
    expect(button, `找不到按钮：${label}`).toBeTruthy()
    await act(async () => { button!.click() })

    await vi.waitFor(() => expect(dialogText()).toContain('替换'))
    expect(dialogText()).toContain('原文不会保留')
    // 字数要写出来，作者才知道会丢多少
    expect(dialogText()).toMatch(/已经有\s*\d+\s*字/)
  })

  it('确认框点「取消」→ 不发起任何生成', async () => {
    project({ worldSetting: '旧港以潮汐计时。'.repeat(10) })
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())

    const before = invoke.mock.calls.length
    await act(async () => { buttonByName('AI 生成「世界观 · 骨架」')!.click() })
    await vi.waitFor(() => expect(dialogText()).toContain('替换'))

    await act(async () => { dialogButton('取消')!.click() })
    // 对话框关掉，且没有新的模型请求
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(invoke.mock.calls.length).toBe(before)
  })

  it('空栏点「AI 生成」→ 不弹确认（没有东西可替换）', async () => {
    project({ worldSetting: '', coreOutline: '' })
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())

    await act(async () => { buttonByName('AI 生成「世界观 · 骨架」')?.click() })
    await act(async () => { await Promise.resolve() })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
})

describe('模拟点击：追加也要说一声', () => {
  it('配角有内容 → 弹追加确认，说明会接在后面', async () => {
    project({ supportingCharacters: '柳三娘，四十三岁，镇口酒肆的老板娘。' })
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())

    const button = buttonByName('AI 生成「配角与人设补充」')
    expect(button).toBeTruthy()
    await act(async () => { button!.click() })

    await vi.waitFor(() => expect(dialogText()).toContain('追加'))
    expect(dialogText()).toContain('原文保留')
    // 要告诉作者怎么「换掉而不是叠加」
    expect(dialogText()).toContain('先清空这一栏')
  })
})

describe('模拟点击：作品简介只说真话', () => {
  it('占位符不再承诺「留空 AI 会写」；脚注不再说「发布和书架」', async () => {
    project()
    coreContents('', '')
    await mount()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())

    const blurb = host!.querySelector('.stage-setup-blurb')!
    const area = blurb.querySelector<HTMLTextAreaElement>('textarea')!
    expect(area.placeholder).not.toContain('留空的话 AI 会')
    expect(area.placeholder).toContain('留空不会自动生成')

    const foot = blurb.querySelector('.stage-setup-outline-foot')!.textContent ?? ''
    expect(foot).not.toContain('发布和书架')
    expect(foot).toContain('不参与写作')
  })
})
