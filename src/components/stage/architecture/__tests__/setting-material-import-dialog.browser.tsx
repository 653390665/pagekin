import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { SettingMaterialImportDialog } from '../SettingMaterialImportDialog'
import { ExtractSettingMaterialFieldsCommand } from '../../../../services/workflows/commands/setting-material.command'
import { globalEventBus } from '../../../../shared/event-bus'
import { setActiveProjectSessionContext } from '../../../../shared/project-session-context'
import { useEditorStore } from '../../../../stores/editor-store'
import { useLLMStore } from '../../../../stores/llm-store'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'
import { useWorkflowStore } from '../../../../stores/workflow-store'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const session = {
  projectId: 'project-zuodao',
  leaseId: 'lease-zuodao',
  projectPath: 'C:/novels/zuodao',
}

function makeProject() {
  return {
    id: session.projectId,
    sessionLease: session.leaseId,
    name: '左道指南',
    path: session.projectPath,
    createdAt: '2026-12-08T00:00:00Z',
    updatedAt: '2026-12-08T00:00:00Z',
    chaptersCount: 0,
    totalWords: 0,
    novelConfig: {
      genre: '都市怪谈',
      subGenre: '',
      targetAudience: '',
      totalChapters: 100,
      wordsPerChapter: 3000,
      plotStructure: 'three_act' as const,
      narrativePOV: 'third_limited' as const,
      writingStyle: '',
      globalGuidance: '',
      coreOutline: '',
      worldSetting: '作者亲手写的旧底稿',
      goldenFinger: '',
      protagonistProfile: '',
      supportingCharacters: '',
      referenceWorks: '',
    },
    chapters: [],
    characters: [],
  }
}

const originals = {
  project: useProjectStore.getState(),
  locale: useLocaleStore.getState(),
  llm: useLLMStore.getState(),
  workflow: useWorkflowStore.getState(),
}

let host: HTMLDivElement | null = null
let root: Root | null = null
const invoke = vi.fn()

async function renderDialog(onOpenChange = vi.fn(), onCompleted = vi.fn()) {
  await act(async () => {
    root!.render(
      <div className="paper-ink">
        <SettingMaterialImportDialog
          open
          onOpenChange={onOpenChange}
          projectKey={session.projectPath}
          onCompleted={onCompleted}
        />
      </div>,
    )
  })
}

beforeEach(() => {
  invoke.mockReset()
  Object.defineProperty(window, 'aiNovelAPI', {
    configurable: true,
    value: { invoke, on: () => () => {} },
  })
  useProjectStore.setState({ currentProject: makeProject() as never })
  useEditorStore.setState({ tabs: [], activeTabId: null })
  useLLMStore.setState({
    models: [{
      id: 'model-1',
      name: '测试模型',
      provider: 'openai',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'test-key',
      modelName: 'test-model',
      purposes: ['generation'],
    }] as never,
    defaultModelId: 'model-1',
    stageModelIds: {},
  })
  useLocaleStore.setState({ locale: 'zh-CN', initialized: true })
  useWorkflowStore.setState({ activeRuns: [], history: [], getResourceConflict: () => null })
  setActiveProjectSessionContext(session)

  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  host?.remove()
  host = null
  root = null
  Reflect.deleteProperty(window, 'aiNovelAPI')
  setActiveProjectSessionContext(null)
  useProjectStore.setState(originals.project)
  useLocaleStore.setState(originals.locale)
  useLLMStore.setState(originals.llm)
  useWorkflowStore.setState(originals.workflow)
  vi.restoreAllMocks()
})

describe('SettingMaterialImportDialog', () => {
  it('saves directly into knowledge base without calling LLM when kb-only mode is selected', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user' || channel === 'skills:list-presets' || channel === 'fs:list-dir') {
        return []
      }
      if (channel === 'fs:check-exists') {
        return false
      }
      if (channel === 'dialog:select-knowledge-files') {
        return [{ grantId: 'g-1', displayName: '遗物大全.docx' }]
      }
      if (channel === 'fs:grant-read-file') {
        return { success: true, content: '遗物编号 01：因果秤。' }
      }
      if (channel === 'kb:import-planning-text') {
        return { success: true, docId: 'doc-1', chunkCount: 1 }
      }
      return { success: true }
    })

    const onOpenChange = vi.fn()
    const onCompleted = vi.fn()
    await renderDialog(onOpenChange, onCompleted)

    await page.getByRole('button', { name: '仅作参考存入知识库' }).click()
    await page.getByRole('button', { name: /选择文件/ }).click()
    await expect.element(page.getByText(/遗物大全\.docx/)).toBeVisible()

    await page.getByRole('button', { name: '仅存入知识库' }).click()

    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('kb:import-planning-text', '遗物编号 01：因果秤。', '遗物大全.docx', session.projectPath, session)
    })
    expect(invoke.mock.calls.some(([ch]) => ch === 'db:project-core-update')).toBe(false)
    expect(onCompleted).toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('previews extracted fields, protects non-empty author fields by default, and syncs confirmed promotion', async () => {
    const savedCore: Record<string, unknown> = {
      genre: '都市怪谈',
      subGenre: '',
      targetAudience: '',
      totalChapters: 100,
      wordsPerChapter: 3000,
      plotStructure: 'three_act',
      narrativePov: 'third_limited',
      writingStyle: '',
      globalGuidance: '',
      coreOutline: '',
      worldSetting: '作者亲手写的旧底稿',
      goldenFinger: '',
      protagonistProfile: '',
      supportingCharacters: '',
      premise: '',
      worldbuilding: '',
      synopsis: '',
    }
    invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
      if (channel === 'skills:list-user' || channel === 'skills:list-presets' || channel === 'fs:list-dir') {
        return []
      }
      if (channel === 'fs:check-exists') {
        return false
      }
      if (channel === 'db:project-core-get') {
        return { ...savedCore }
      }
      if (channel === 'db:project-core-update') {
        Object.assign(savedCore, args[0] as Record<string, unknown>)
        return { success: true }
      }
      return { success: true }
    })

    const extractSpy = vi.spyOn(ExtractSettingMaterialFieldsCommand.prototype, 'execute').mockResolvedValueOnce({
      worldSetting: 'AI 摘要版底稿（不应默认覆盖）',
      goldenFinger: '等价因果律天平',
      worldbuilding: '# 深渊白皮书\n不可违背的因果法则',
    })

    const archEvents: string[] = []
    const offArch = globalEventBus.on('ARCH_FILE_UPDATED', payload => archEvents.push(payload.fileName))

    try {
      const onOpenChange = vi.fn()
      await renderDialog(onOpenChange)

      // Uncheck extractCharacters so only settings are applied in this assertion
      await page.getByLabelText(/同时提取角色卡候选/).click()
      await page.getByLabelText('粘贴设定或参考资料正文').fill('这里粘贴了世界观设定白皮书与金手指规则。')

      await page.getByRole('button', { name: '下一步：识别并预览…' }).click()
      await expect.element(page.getByText('确认发送设定资料给模型')).toBeVisible()

      await page.getByRole('button', { name: '发送并识别' }).click()
      await vi.waitFor(() => {
        expect(extractSpy).toHaveBeenCalledTimes(1)
      })

      await expect.element(page.getByText('预览并确认转正字段')).toBeVisible()
      await expect.element(page.getByText('已有内容 · 勾选将覆盖')).toBeVisible()

      const worldSettingBox = document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
      const labels = [...worldSettingBox].map(input => ({
        text: input.closest('label')?.textContent ?? '',
        checked: input.checked,
      }))
      expect(labels.find(item => item.text.includes('世界观 · 底稿'))?.checked).toBe(false)
      expect(labels.find(item => item.text.includes('金手指'))?.checked).toBe(true)
      expect(labels.find(item => item.text.includes('世界观 · 完整版'))?.checked).toBe(true)

      await page.getByRole('button', { name: '确认写入已选设定' }).click()

      await vi.waitFor(() => {
        expect(invoke).toHaveBeenCalledWith(
          'db:project-core-update',
          {
            goldenFinger: '等价因果律天平',
            worldbuilding: '# 深渊白皮书\n不可违背的因果法则',
          },
          session.projectPath,
          session,
        )
      })
      expect(useProjectStore.getState().currentProject?.novelConfig.goldenFinger).toBe('等价因果律天平')
      expect(useProjectStore.getState().currentProject?.novelConfig.worldSetting).toBe('作者亲手写的旧底稿')
      expect(archEvents).toContain('worldbuilding.md')
    } finally {
      offArch()
    }
  })
})
