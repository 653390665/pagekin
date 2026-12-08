/* eslint-disable react-refresh/only-export-components */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreApi } from 'zustand'
import { act } from 'react'
import { userEvent } from 'vitest/browser'
import { createRoot, type Root } from 'react-dom/client'

import type { NovelConfig, ProjectData } from '../../../../shared/ipc-channels'
import { setActiveProjectSessionContext } from '../../../../shared/project-session-context'
import { useEditorStore } from '../../../../stores/editor-store'
import { useLayoutStore } from '../../../../stores/layout-store'
import { useLLMStore } from '../../../../stores/llm-store'
import { useProjectStore } from '../../../../stores/project-store'
import { useWorkflowStore } from '../../../../stores/workflow-store'
import { IS_MAC } from '../../shortcut-keys'
import { useStageShortcuts } from '../../use-stage-shortcuts'
import { recordAiSources, type AiSources } from '../../../../shared/novel-config-ai-sources'
import StageSetup from '../StageSetup'

const COMMAND = IS_MAC ? { metaKey: true } : { ctrlKey: true }

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function snapshot<T>(store: StoreApi<T>): () => void {
  const state = store.getState()
  return () => store.setState(state, true)
}
const restores = [snapshot(useLayoutStore), snapshot(useProjectStore), snapshot(useLLMStore), snapshot(useEditorStore), snapshot(useWorkflowStore)]

const PATH = 'C:\\novels\\island'
const SESSION = { projectId: 'island', leaseId: 'lease-1', projectPath: PATH }
const BLANK: Partial<NovelConfig> = {
  coreOutline: '', genre: '', subGenre: '', targetAudience: '', totalChapters: 24, wordsPerChapter: 3000,
  worldSetting: '', goldenFinger: '', protagonistProfile: '', globalGuidance: '', writingStyle: '', referenceWorks: '',
  narrativePOV: 'third_limited', plotStructure: 'three_act', writingLanguage: 'zh-CN',
}

let root: Root | undefined
let host: HTMLDivElement | undefined

function project(config: Partial<NovelConfig>, aiSources?: AiSources) {
  setActiveProjectSessionContext(SESSION)
  useProjectStore.setState({ currentProject: { id: 'island', sessionLease: 'lease-1', name: '雾岛', path: PATH, novelConfig: { ...BLANK, ...config }, aiSources } as unknown as ProjectData })
}

function Shortcuts() {
  useStageShortcuts({ library: false, focus: false })
  return null
}

async function mount() {
  host = document.createElement('div')
  host.className = 'paper-ink stage-shell'
  host.style.cssText = 'width: 1200px; height: 900px;'
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(<><Shortcuts /><StageSetup projectKey={PATH} /></>))
}

const alertText = () => [...host!.querySelectorAll('[role="alert"]')].map(node => node.textContent).join(' | ')
const dirtyConfigTab = () => useEditorStore.setState({ tabs: [{ id: 'config', name: '设定', type: 'config', projectKey: PATH, dirty: true }] as never, activeTabId: 'config' })
const SAVE_FAILED = '没能保存。设定还在这一页，没有丢，可以再保存一次。'

const byName = (name: string | RegExp) => [...document.querySelectorAll<HTMLButtonElement>('button')]
  .find(button => {
    const label = button.getAttribute('aria-label') ?? button.textContent?.trim() ?? ''
    return typeof name === 'string' ? label === name : name.test(label)
  })
const next = () => byName(/^下一步：故事架构/)!
const hint = () => host!.querySelector('.stage-setup-foot [role="status"]')!.textContent
const field = (label: RegExp) => [...host!.querySelectorAll<HTMLSelectElement | HTMLTextAreaElement>('select, textarea')]
  .find(control => label.test(control.labels?.[0]?.textContent ?? ''))!
const requiredLabel = (name: string) => [...host!.querySelectorAll('.stage-setup-label')].find(label => label.textContent?.startsWith(name))!
const sheetRow = (name: string) => [...host!.querySelectorAll('.stage-setup-row')].find(row => row.querySelector('label')?.textContent === name)!
const sheetMarks = () => Object.fromEntries([...host!.querySelectorAll('.stage-setup-row')]
  .map(row => [row.querySelector('label')!.textContent, row.querySelector('[data-mark]')?.textContent ?? null]))
const sheetCount = () => host!.querySelector('.stage-setup-sheet-count')!.textContent

async function click(element: HTMLElement | undefined) {
  expect(element, '要点击的元素存在').toBeTruthy()
  await act(async () => element!.click())
}

/**
 * 替换确认：成段叙述字段已有内容时，点「AI 生成」会先弹这个。
 * 确认按钮的文案是「替换并生成」。
 */
async function confirmReplace() {
  const button = await vi.waitFor(() => {
    const found = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
      .find(node => node.textContent?.includes('替换并生成'))
    expect(found, '找不到「替换并生成」按钮').toBeTruthy()
    return found!
  })
  await act(async () => { button.click() })
}

async function choose(select: HTMLSelectElement, value: string) {  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

async function write(textarea: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  useWorkflowStore.setState({ startWorkflow: vi.fn(async () => undefined), getResourceConflict: () => null } as never)
  useLLMStore.setState({ loaded: true, models: [{ id: 'model', purposes: ['generation'] }] as never, defaultModelId: 'model' })
  useEditorStore.setState({ tabs: [], activeTabId: null })
  useProjectStore.setState({ saveProject: vi.fn(async () => true) } as never)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
  setActiveProjectSessionContext(null)
  for (const restore of restores) restore()
  vi.restoreAllMocks()
})

describe('设定页', () => {
  it('必填未齐时仍可点击下一步前往架构页起脑洞，同时保留底部「还差 X 项」温和提示', async () => {
    project({})
    await mount()
    expect(next().disabled).toBe(false)
    expect(hint()).toBe('还差 2 项：类型、目标读者')
    expect(next().getAttribute('aria-describedby')).toBe(host!.querySelector('.stage-setup-foot [role="status"]')!.id)

    await choose(field(/^类型/) as HTMLSelectElement, '悬疑')
    expect(hint()).toBe('选好目标读者就能继续')
    expect(next().disabled).toBe(false)
    expect(host!.querySelector('[data-missing]')?.textContent).toBe('目标读者 · 必填')

    await choose(field(/^目标读者/) as HTMLSelectElement, '全龄')
    expect(hint()).toBe('设定已齐，可以往下走')
    expect(next().disabled).toBe(false)
    expect([...host!.querySelectorAll('.pi-btn--primary')]).toHaveLength(1)

    await click(next())
    expect(useEditorStore.getState().tabs.map(tab => tab.type)).toContain('world-building')
  })

  it('用 AI 助手对话构思的引导文案不暴露底层工具函数名', async () => {
    project({})
    await mount()
    await click(byName('用 AI 助手对话构思'))
    const sheet = useLayoutStore.getState()
    void sheet
    const { useStageStore } = await import('../../../../stores/navigation/stage-store')
    const seed = useStageStore.getState().sheet
    expect(seed?.kind).toBe('agent')
    if (seed?.kind === 'agent') {
      expect(seed.promptSeed).toBeTruthy()
      expect(seed.promptSeed).not.toContain('propose_novel_config')
    }
  })

  it('下一步先保存设定再去架构', async () => {
    project({ coreOutline: '雾钟提前一刻响起。', genre: '悬疑', targetAudience: '全龄' })
    useEditorStore.setState({ tabs: [{ id: 'config', name: '设定', type: 'config', projectKey: PATH, dirty: true }] as never, activeTabId: 'config' })
    await mount()
    await click(next())
    expect(useProjectStore.getState().saveProject).toHaveBeenCalledTimes(1)
    expect(useEditorStore.getState().tabs.map(tab => tab.type)).toContain('world-building')
  })

  describe('下一步的保存还没返回时作者已经离开，保存完成后不把作者拉去架构', () => {
    let finishSave: (saved: boolean) => void = () => {}
    async function clickNextWithSlowSave() {
      project({ coreOutline: '雾钟提前一刻响起。', genre: '悬疑', targetAudience: '全龄' })
      dirtyConfigTab()
      useProjectStore.setState({ saveProject: vi.fn(() => new Promise<boolean>(resolve => { finishSave = resolve })) } as never)
      await mount()
      await click(next())
    }

    it('回到了书房', async () => {
      await clickNextWithSlowSave()
      await act(async () => useLayoutStore.getState().setSidebarView('home'))
      await act(async () => finishSave(true))
      expect(useLayoutStore.getState().sidebarView).toBe('home')
      expect(useEditorStore.getState().tabs.map(tab => tab.type)).toEqual(['config'])
    })

    it('打开了设置页', async () => {
      await clickNextWithSlowSave()
      await act(async () => useLayoutStore.setState({ settingsOpen: true, settingsSection: 'llm' }))
      await act(async () => finishSave(true))
      expect(useLayoutStore.getState().settingsOpen).toBe(true)
      expect(useEditorStore.getState().tabs.map(tab => tab.type)).toEqual(['config'])
    })

    it('换到了这部作品的另一个标签', async () => {
      await clickNextWithSlowSave()
      await act(async () => useEditorStore.setState(state => ({
        tabs: [...state.tabs, { id: 'kb', name: '知识库', type: 'knowledge-base', projectKey: PATH, dirty: false } as never],
        activeTabId: 'kb',
      })))
      await act(async () => finishSave(true))
      expect(useEditorStore.getState().activeTabId).toBe('kb')
      expect(useEditorStore.getState().tabs.map(tab => tab.type)).toEqual(['config', 'knowledge-base'])
    })

    // 换作品时会话先失效，save 返回 false 就停了，走不到位置比较。
    it('打开了另一部作品', async () => {
      await clickNextWithSlowSave()
      const other = { projectId: 'harbor', leaseId: 'lease-2', projectPath: 'C:\\novels\\harbor' }
      setActiveProjectSessionContext(other)
      await act(async () => useProjectStore.setState({ currentProject: { id: 'harbor', sessionLease: 'lease-2', name: '港口', path: other.projectPath, novelConfig: { ...BLANK } } as unknown as ProjectData }))
      await act(async () => finishSave(true))
      expect(useEditorStore.getState().tabs.filter(tab => tab.projectKey === other.projectPath)).toEqual([])
    })
  })

  it('Ctrl S 的保存还没返回时下一步不可点，返回后可点并去架构', async () => {
    let finishSave: (saved: boolean) => void = () => {}
    project({ coreOutline: '雾钟提前一刻响起。', genre: '悬疑', targetAudience: '全龄' })
    dirtyConfigTab()
    useProjectStore.setState({ saveProject: vi.fn(() => new Promise<boolean>(resolve => { finishSave = resolve })) } as never)
    await mount()
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ...COMMAND, bubbles: true, cancelable: true })) })
    expect(next().disabled).toBe(true)
    await act(async () => {
      useEditorStore.setState(state => ({ tabs: state.tabs.map(tab => ({ ...tab, dirty: false })) }))
      finishSave(true)
    })
    expect(next().disabled).toBe(false)
    await click(next())
    expect(useEditorStore.getState().tabs.map(tab => tab.type)).toContain('world-building')
    expect(useProjectStore.getState().saveProject).toHaveBeenCalledTimes(1)
  })

  it('新作品三项必填先用中性的「必填」；离开空着的一项或只差最后一项时才标红', async () => {
    project({})
    await mount()
    const labels = () => ['类型', '篇幅', '目标读者'].map(name => [requiredLabel(name).textContent, requiredLabel(name).hasAttribute('data-missing')])
    expect(labels()).toEqual([['类型 · 必填', false], ['篇幅', false], ['目标读者 · 必填', false]])

    const genreSelect = field(/^类型/) as HTMLSelectElement
    await act(async () => { genreSelect.focus(); genreSelect.blur() })
    expect(labels()[0]).toEqual(['类型 · 必填', true])
    expect(labels()[2]).toEqual(['目标读者 · 必填', false])
  })

  it('篇幅没填全时，焦点离开篇幅也标红，与其他必填项同一时机', async () => {
    project({ wordsPerChapter: 0 })
    await mount()
    const length = () => requiredLabel('篇幅')
    expect([length().textContent, length().hasAttribute('data-missing')]).toEqual(['篇幅 · 必填', false])

    const chapters = host!.querySelector<HTMLInputElement>('input[aria-label="总章数"]')!
    await act(async () => { chapters.focus(); chapters.blur() })
    expect([length().textContent, length().hasAttribute('data-missing')]).toEqual(['篇幅 · 必填', true])
  })

  it('篇幅超出安全整数时仍算没填全，与预览卡（主进程按安全整数判断）一致', async () => {
    project({ totalChapters: 2 ** 53 })
    await mount()
    expect(requiredLabel('篇幅').textContent).toBe('篇幅 · 必填')
  })

  it('新书：基本设定排在写作规约之上，细则都标「未填」，底栏写明还差的必填项', async () => {
    project({})
    await mount()
    const order = ['.stage-setup-basics', '.stage-setup-sheet'].map(selector => host!.querySelector(selector)!)
    expect(order[0].compareDocumentPosition(order[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(sheetCount()).toBe('3 项 · 3 项未填')
    expect(Object.values(sheetMarks())).toEqual(['未填', '未填', '未填'])
    expect(hint()).toBe('还差 2 项：类型、目标读者')
  })

  it('AI 按钮不可用时读屏能听到原因', async () => {
    useLLMStore.setState({ loaded: true, defaultModelId: null })
    project({ genre: '悬疑' })
    await mount()
    const reason = (button: HTMLButtonElement | undefined) => document.getElementById(button!.getAttribute('aria-describedby') ?? '')?.textContent
    expect(reason(byName('AI 补全其余设定'))).toBe('先在设置里添加 AI 模型')
    expect(reason(byName('AI 生成「文风」'))).toBe('先在设置里添加 AI 模型')
    await act(async () => root!.unmount())
    host!.remove()

    useLLMStore.setState({ loaded: true, models: [{ id: 'model', purposes: ['generation'] }] as never, defaultModelId: 'model' })
    project({})
    await mount()
    expect(reason(byName('AI 补全其余设定'))).toBe('先选好类型或在架构页写下核心灵感，AI 才能补全其余设定')
    expect(byName('AI 生成「文风」')?.hasAttribute('aria-describedby')).toBe(false)
  })

  it('AI 按钮按规划环节实际能用的模型判断，和点下去时的门槛一致', async () => {
    const reason = (button: HTMLButtonElement | undefined) => document.getElementById(button!.getAttribute('aria-describedby') ?? '')?.textContent
    useLLMStore.setState({ loaded: true, models: [{ id: 'model', purposes: ['refinement'] }] as never, defaultModelId: 'model', stageModelIds: {} })
    project({ genre: '悬疑' })
    await mount()
    expect(reason(byName('AI 生成「文风」'))).toBe('先在设置里添加 AI 模型')
    await act(async () => root!.unmount())
    host!.remove()

    useLLMStore.setState({ loaded: true, models: [{ id: 'planner', purposes: ['generation'] }] as never, defaultModelId: null, stageModelIds: { planning: 'planner' } })
    project({ genre: '悬疑' })
    await mount()
    expect(byName('AI 生成「文风」')?.hasAttribute('aria-describedby')).toBe(false)
  })

  it('保存失败时页面写明设定还在、可以再保存；点保存、Ctrl S 都一样', async () => {
    project({ writingStyle: '短句为主。', genre: '悬疑', targetAudience: '全龄' })
    dirtyConfigTab()
    useProjectStore.setState({ saveProject: vi.fn(async () => false) } as never)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await mount()
    expect(alertText()).toBe('')

    await click(byName(/^保存/))
    await expect.poll(alertText).toBe(SAVE_FAILED)
    expect(byName(/^保存/)?.disabled).toBe(false)

    await write(sheetRow('文风').querySelector('textarea')!, '冷静白描，多用短句。')
    expect(alertText()).toBe('')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ...COMMAND, bubbles: true, cancelable: true })) })
    await expect.poll(alertText).toBe(SAVE_FAILED)
    expect(useProjectStore.getState().saveProject).toHaveBeenCalledTimes(2)
  })

  it('下一步保存失败时留在设定页并写明原因', async () => {
    project({ genre: '悬疑', targetAudience: '全龄' })
    dirtyConfigTab()
    useProjectStore.setState({ saveProject: vi.fn(async () => { throw new Error('磁盘已满') }) } as never)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await mount()
    await click(next())
    await expect.poll(alertText).toBe(SAVE_FAILED)
    expect(useEditorStore.getState().tabs.map(tab => tab.type)).toEqual(['config'])
  })

  it('单项 AI 生成失败时在那一项下面写明原因', async () => {
    project({ writingStyle: '短句为主。', genre: '悬疑' })
    await mount()
    await click(byName('AI 生成「文风」'))
    /*
     * 文风是「成段叙述」，有内容时点生成会整段替换，所以先弹确认。
     */
    await confirmReplace()
    await expect.poll(alertText).toBe('「文风」没有生成：桌面接口 aiNovelAPI 未就绪，请重新启动应用。原来的内容没有改动。')
    expect(host!.querySelector('.stage-setup-sheet [role="alert"]')).not.toBeNull()
    expect(sheetRow('文风').querySelector('textarea')!.value).toBe('短句为主。')

    await choose(field(/^类型/) as HTMLSelectElement, '推理')
    expect(alertText()).not.toBe('')
    await write(sheetRow('文风').querySelector('textarea')!, '冷静克制的短句。')
    expect(alertText()).toBe('')
  })

  it('AI 补全以核心大纲为脑洞启动；已有作者内容时先确认扩写', async () => {
    project({ coreOutline: '雾钟提前一刻响起。', worldSetting: '旧港以潮汐计时。' })
    await mount()
    await click(byName('AI 补全其余设定'))
    const startWorkflow = useWorkflowStore.getState().startWorkflow
    expect(startWorkflow).not.toHaveBeenCalled()
    const dialog = document.querySelector('[role="dialog"]')!
    /*
     * 骨架和核心大纲不再进补全（它们是架构展开的起点，被追加会变成混合文本），
     * 但也不能静默——所以弹窗仍然出现，只是说清「这几栏不会被补全」。
     */
    expect(dialog.querySelector('h2')?.textContent).toBe('补全其余设定？')
    expect([...dialog.querySelectorAll('li')]).toHaveLength(0)
    const skippedNote = dialog.querySelector('[data-expand-skipped]')?.textContent ?? ''
    expect(skippedNote).toContain('核心大纲')
    expect(skippedNote).toContain('世界观 · 底稿')
    expect(skippedNote).toContain('不会被补全')

    await click(byName('继续补全'))
    expect(startWorkflow).toHaveBeenCalledWith(expect.objectContaining({ type: 'config_generation', projectPath: PATH, projectSession: SESSION }))
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('某项设定读出的不是文本时 AI 补全照常走到补全确认；文风、参考作品有作者内容也列进确认', async () => {
    project({ coreOutline: '雾钟提前一刻响起。', worldSetting: 42 as never, writingStyle: '短句为主。', referenceWorks: '《白鲸》' })
    await mount()
    await click(byName('AI 补全其余设定'))
    const dialog = document.querySelector('[role="dialog"]')!
    // 骨架和核心大纲不在追加清单里；文风、参考作品仍在
    expect([...dialog.querySelectorAll('li')].map(item => item.textContent)).toEqual(['文风', '参考作品'])
  })

  it('写作规约的计数是读屏会播报的状态', async () => {
    project({ coreOutline: '雾钟提前一刻响起。', writingStyle: '短句为主。', referenceWorks: '《白鲸》' })
    await mount()
    expect([...document.querySelectorAll('[role="status"]')].map(node => node.textContent)).toContain('3 项 · 1 项未填')
  })

  it('另一个任务占着设定时 AI 补全不启动，补全确认留着', async () => {
    project({ coreOutline: '雾钟提前一刻响起。', worldSetting: '旧港以潮汐计时。' })
    useWorkflowStore.setState({ getResourceConflict: () => ({ title: '生成架构' }) } as never)
    await mount()
    await click(byName('AI 补全其余设定'))
    await click(byName('继续补全'))
    expect(useWorkflowStore.getState().startWorkflow).not.toHaveBeenCalled()
    expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe('补全其余设定？')
  })

  it('没有核心大纲时 AI 补全不可用；没有模型时所有 AI 按钮不可用并给出添加模型的入口', async () => {
    project({})
    await mount()
    expect(byName('AI 补全其余设定')?.disabled).toBe(true)
    await act(async () => root!.unmount())
    host!.remove()

    useLLMStore.setState({ loaded: true, defaultModelId: null })
    project({ coreOutline: '雾钟提前一刻响起。' })
    await mount()
    expect(byName('AI 补全其余设定')?.disabled).toBe(true)
    expect(byName('AI 生成「文风」')?.disabled).toBe(true)
    expect(host!.textContent).toContain('还没有连接 AI 模型')
    await click(byName('添加模型'))
    expect(useLayoutStore.getState()).toMatchObject({ settingsOpen: true, settingsSection: 'llm' })
  })

  it('基本设定八项不用点开就能改；叙事视角、故事结构恒有值，不标「未填」', async () => {
    project({ subGenre: '海港悬疑', narrativePOV: 'first_person' })
    await mount()
    const basics = host!.querySelector('.stage-setup-basics')!
    expect([...basics.querySelectorAll('.stage-setup-field > .stage-setup-label')].map(label => label.textContent))
      .toEqual(['书名', '类型 · 必填', '篇幅', '目标读者 · 必填', '叙事视角', '故事结构', '细分类型', '写作语言', '伏笔沉寂提醒'])
    expect(basics.querySelector('[data-mark]')).toBeNull()
    expect((field(/^叙事视角$/) as HTMLSelectElement).value).toBe('first_person')
    await choose(field(/^故事结构$/) as HTMLSelectElement, 'kishotenketsu')
    expect(useProjectStore.getState().currentProject?.novelConfig.plotStructure).toBe('kishotenketsu')
    await choose(field(/^写作语言$/) as HTMLSelectElement, 'en-US')
    expect(useProjectStore.getState().currentProject?.novelConfig.writingLanguage).toBe('en-US')
    expect(host!.querySelector<HTMLInputElement>('input[placeholder^="如：修仙"]')?.value).toBe('海港悬疑')
  })

  it('写作规约的行内标记与表头计数一致：AI 整项写的标「AI 填写」，在作者原文后补写的标「AI 扩写」，作者一改就消失', async () => {
    const before: Partial<NovelConfig> = { writingStyle: '短句为主。' }
    const written = { writingStyle: '短句为主。\n\n留白多些。', globalGuidance: '每章保留钩子。' }
    project({ ...before, ...written }, recordAiSources(before, {}, written))
    await mount()
    expect(sheetMarks()).toEqual({ 文风: 'AI 扩写', 全局写作要求: 'AI 填写', 参考作品: '未填' })
    expect(sheetCount()).toBe('3 项 · 1 项未填 · 1 项 AI 填写 · 1 项 AI 扩写')

    await write(sheetRow('全局写作要求').querySelector('textarea')!, '每章保留钩子，节奏紧凑。')
    expect(sheetMarks().全局写作要求).toBeNull()
    expect(sheetCount()).toBe('3 项 · 1 项未填 · 1 项 AI 扩写')
  })

  it('长内容的写作规约都随内容长高，不在框里滚动', async () => {
    const long = Array.from({ length: 14 }, (_, line) => `第 ${line + 1} 行：旧港的雾钟每晚报时，一天比一天早一刻。`).join('\n')
    project({ writingStyle: long, globalGuidance: long, referenceWorks: long })
    await mount()
    const textareas = [...host!.querySelectorAll<HTMLTextAreaElement>('.stage-setup textarea')]
    // 3 项全局写作规约（coreOutline / worldSetting / goldenFinger 已归位至「架构」）
    expect(textareas).toHaveLength(3)
    expect(textareas.filter(node => node.scrollHeight > node.clientHeight + 1).map(node => node.labels?.[0]?.textContent)).toEqual([])
  })

  it('窄窗口（1024 宽、缩放 150% 时主区约 420px）：写作规约的输入框仍占满一行，名字与状态移到上面', async () => {
    project({ writingStyle: '短句为主。' })
    await mount()
    host!.style.width = '420px'
    const sheet = host!.querySelector<HTMLElement>('.stage-setup-sheet')!
    const widths = [...sheet.querySelectorAll<HTMLTextAreaElement>('.stage-setup-row-input')].map(node => node.getBoundingClientRect().width)
    expect(widths).toHaveLength(3)
    expect(widths.filter(width => width < sheet.clientWidth * 0.6)).toEqual([])
  })

  it('某项设定读出的不是文本时，这一行显示为空、可以照常填写，整页不崩；视角不在选项里时留着原值', async () => {
    project({ writingStyle: 42 as never, genre: 7 as never, narrativePOV: 'second_person' as never, coreOutline: null as never })
    await mount()
    expect(sheetMarks()['文风']).toBe('未填')
    expect((field(/^叙事视角$/) as HTMLSelectElement).value).toBe('second_person')
    expect(requiredLabel('类型').textContent).toBe('类型 · 必填')
    await write(sheetRow('文风').querySelector('textarea')!, '冷静白描，多用短句。')
    expect(useProjectStore.getState().currentProject?.novelConfig.writingStyle).toBe('冷静白描，多用短句。')
    expect(sheetMarks()['文风']).toBeNull()
  })

  it('伏笔沉寂提醒清空后重新输入：退格删掉 5 再输 7 得 7，不是 17；空着离开回到默认的 3 章', async () => {
    project({ narrativeThreadDormantChapterThreshold: 5 })
    await mount()
    const input = host!.querySelector<HTMLInputElement>('input[aria-label="伏笔沉寂提醒（章）"]')!
    // 上一条用例留下的提示会挡住指针，直接聚焦后用键盘输入。
    await act(async () => input.focus())
    await userEvent.keyboard('{End}{Backspace}')
    await userEvent.keyboard('7')
    expect(input.value).toBe('7')
    await userEvent.keyboard('{Backspace}')
    await act(async () => input.blur())
    expect(input.value).toBe('3')
  })
})

describe('设定页的保存跨切标签', () => {
  it('Ctrl S 的保存还没返回时切到别的标签再切回：下一步仍不可点，再按 Ctrl S 也不重发，保存只发 1 次', async () => {
    let finishSave: (saved: boolean) => void = () => {}
    project({ coreOutline: '雾钟提前一刻响起。', genre: '悬疑', targetAudience: '全龄' })
    dirtyConfigTab()
    useProjectStore.setState({ saveProject: vi.fn(() => new Promise<boolean>(resolve => { finishSave = resolve })) } as never)
    await mount()
    const ctrlS = () => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ...COMMAND, bubbles: true, cancelable: true })) })
    await ctrlS()
    await act(async () => root!.render(<Shortcuts />))
    await act(async () => root!.render(<><Shortcuts /><StageSetup projectKey={PATH} /></>))
    expect(next().disabled).toBe(true)
    await click(next())
    await ctrlS()
    expect(useProjectStore.getState().saveProject).toHaveBeenCalledTimes(1)
    await act(async () => {
      useEditorStore.setState(state => ({ tabs: state.tabs.map(tab => ({ ...tab, dirty: false })) }))
      finishSave(true)
    })
    expect(next().disabled).toBe(false)
  })
})
