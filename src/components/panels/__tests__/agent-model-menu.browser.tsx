import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { ModelProfile } from '../../../shared/ipc-channels'
import { parseSkillMd, skillRegistry } from '../../../services/agent/skill-registry'
import { useAgentStore } from '../../../stores/agent-store'
import { useLLMStore } from '../../../stores/llm-store'
import { useLocaleStore } from '../../../stores/locale-store'
import { useProjectStore } from '../../../stores/project-store'
import AgentInputBox from '../agent/AgentInputBox'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const profile = (id: string, name: string, purposes: ModelProfile['purposes']): ModelProfile => ({
  id, name, provider: 'custom', protocol: 'openai', modelName: id, apiKey: 'k', baseUrl: 'https://example.test/v1', temperature: 0.7, maxTokens: 4096, purposes,
})

const originalLLM = useLLMStore.getState()
const originalLocale = useLocaleStore.getState()
const originalProject = useProjectStore.getState()
const originalAgent = useAgentStore.getState()
let root: Root
let container: HTMLDivElement

beforeEach(async () => {
  useLocaleStore.setState({ locale: 'zh-CN' })
  useLLMStore.setState({
    loaded: true,
    defaultModelId: 'writer',
    models: [profile('writer', '写稿模型', ['generation']), profile('finder', '检索专用', ['embedding']), profile('ranker', '重排专用', ['rerank']), profile('both', '检索两用', ['embedding', 'rerank']), profile('polisher', '修稿专用', ['refinement']), profile('digest', '摘要专用', ['summary'])],
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root.render(<AgentInputBox />))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  skillRegistry.clear()
  useLLMStore.setState(originalLLM, true)
  useLocaleStore.setState(originalLocale, true)
  useProjectStore.setState(originalProject, true)
  useAgentStore.setState(originalAgent, true)
})

it('助手的模型菜单列出生成、修稿、摘要档案，不列只做检索的档案', async () => {
  const trigger = [...container.querySelectorAll('button')].find(button => button.textContent?.includes('写稿模型'))!
  await act(async () => trigger.click())
  const text = container.textContent ?? ''
  expect(text).toContain('写稿模型')
  expect(text).toContain('修稿专用')
  expect(text).toContain('摘要专用')
  expect(text).not.toContain('重排专用')
  expect(text).not.toContain('检索专用')
  expect(text).not.toContain('检索两用')
})

it('斜杠菜单展示 Skill 中文名，且补全参数后按 Enter 直接发送而不清空参数', async () => {
  const sendMessage = vi.fn(async () => {})
  useProjectStore.setState({
    currentProject: { id: 'p1', path: 'C:/novels/p1', name: 'P1', sessionLease: 'l1' } as never,
  })
  useAgentStore.setState({ sendMessage: sendMessage as never })
  skillRegistry.clear()
  skillRegistry.register(parseSkillMd(
    '---\nname: scene-craft\ndisplay_name: 场景塑造秘籍\ndescription: 以动作推进冲突场景\nstage: drafting\n---\n场景体例',
    'scene-craft',
    'user',
    'managed://skills/scene-craft',
    'managed://skills/scene-craft/SKILL.md',
  )!)

  await act(async () => root.render(<AgentInputBox />))
  const textarea = container.querySelector('textarea')!
  const setNativeValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!

  await act(async () => {
    setNativeValue.call(textarea, '/scene')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(container.textContent).toContain('场景塑造秘籍')
  expect(container.textContent).toContain('/scene-craft')

  const skillOption = [...container.querySelectorAll('button')].find(btn => btn.textContent?.includes('场景塑造秘籍'))!
  await act(async () => skillOption.click())
  expect(textarea.value).toBe('/scene-craft ')

  await act(async () => {
    setNativeValue.call(textarea, '/scene-craft 雨夜古宅')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(container.textContent).not.toContain('场景塑造秘籍')

  await act(async () => {
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  expect(sendMessage).toHaveBeenCalledWith('/scene-craft 雨夜古宅')
})
