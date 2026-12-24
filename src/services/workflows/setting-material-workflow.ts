import type { ProjectCoreData } from '../../../electron/repositories/project-core-repository'
import { globalEventBus } from '../../shared/event-bus'
import type { NovelConfig, ProjectSessionContext } from '../../shared/ipc-channels'
import { projectSessionContextFromProject, sameProjectSessionContext } from '../../shared/project-session-context'
import { localize } from '../../i18n/core'
import type { Locale } from '../../i18n/types'
import {
  resolveSettingExtractionBudgetChars,
  type ExtractedSettingFields,
} from '../../shared/setting-material-parser'
import { resolveContextWindow } from '../../shared/model-profile-draft'
import { useLLMStore } from '../../stores/llm-store'
import { useLocaleStore } from '../../stores/locale-store'
import { useProjectStore } from '../../stores/project-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { randomUUID } from '../../utils/id'
import { ipc } from '../ipc-client'
import type { PlanningMaterial } from '../knowledge-service'
import { configFieldsFromCore, publishAdoptedArchitecture } from './import-suggestions'

export interface SettingMaterialExtractionParams {
  projectSession: ProjectSessionContext
  materials: readonly PlanningMaterial[]
  generationModelId: string
  uiLocale?: Locale
}

export interface SettingMaterialExtractionResult {
  runId: string
  status: 'completed' | 'failed' | 'cancelled'
  error?: string
  fields: ExtractedSettingFields
}

const ARCH_CORE_FIELDS = ['premise', 'worldbuilding', 'synopsis'] as const

/** Runs AI extraction of story setup and architecture fields without touching project files yet. */
export async function extractSettingMaterialFieldsViaWorkflow(
  params: SettingMaterialExtractionParams,
): Promise<SettingMaterialExtractionResult> {
  const uiLocale = params.uiLocale ?? useLocaleStore.getState().locale
  const text = (zhCNText: string, enUSText: string) => localize(uiLocale, zhCNText, enUSText)
  if (!sameProjectSessionContext(
    params.projectSession,
    projectSessionContextFromProject(useProjectStore.getState().currentProject),
  )) {
    throw new Error(text('当前项目已切换，无法提取设定资料', 'The project changed, so setting materials cannot be extracted.'))
  }
  const projectSession = Object.freeze({ ...params.projectSession })
  const materials = params.materials.map(item => Object.freeze({ ...item }))
  let extracted: ExtractedSettingFields = {}

  const runId = await useWorkflowStore.getState().startWorkflow({
    type: 'post_process',
    title: text('从资料提取设定与架构', 'Extract setup & architecture from materials'),
    projectPath: projectSession.projectPath,
    projectSession,
    generationModelId: params.generationModelId,
    uiLocale,
    steps: [
      {
        name: text('识别设定与架构字段', 'Extract setup & architecture fields'),
        description: text(
          '从作者资料中提取核心大纲、金手指、世界观、故事前提、文风与写作要求，确认后才写入',
          'Extract outline, hook, worldbuilding, premise, and style fields without saving until confirmed',
        ),
        executor: async (step, context, callbacks) => {
          const { ExtractSettingMaterialFieldsCommand } = await import('./commands/setting-material.command')
          const model = useLLMStore.getState().models.find(candidate => candidate.id === params.generationModelId)
          const maxInputChars = resolveSettingExtractionBudgetChars(model ? resolveContextWindow(model).tokens : null)
          extracted = await new ExtractSettingMaterialFieldsCommand(materials, undefined, maxInputChars).execute({ step, context, callbacks })
          context.data.extractedSettingFields = extracted
        },
      },
    ],
    onComplete: {
      mode: 'silent',
      message: text('设定与架构字段提取完成', 'Setup and architecture extraction complete'),
    },
  }, true)

  const run = useWorkflowStore.getState().history.find(candidate => candidate.id === runId)
  if (!run || run.status !== 'completed') {
    return {
      runId,
      status: run?.status === 'cancelled' ? 'cancelled' : 'failed',
      error: run?.error,
      fields: {},
    }
  }
  return {
    runId,
    status: 'completed',
    fields: extracted,
  }
}

/** Atomically writes author-confirmed setting/architecture fields and syncs UI stores & open tabs. */
export async function commitPromotedSettingFields(
  selectedFields: ExtractedSettingFields,
  projectSession: ProjectSessionContext,
): Promise<ProjectCoreData | null> {
  const entries = Object.entries(selectedFields).filter(([, value]) => typeof value === 'string' && value.trim().length > 0)
  if (entries.length === 0) return null

  const patch = Object.fromEntries(entries) as Partial<ProjectCoreData>
  const updateResult = await ipc.invokeWithProjectSession(
    projectSession,
    'db:project-core-update',
    patch,
    projectSession.projectPath,
  )
  if (!updateResult.success) {
    throw new Error(updateResult.error || 'PROJECT_CORE_UPDATE_FAILED')
  }

  const core = await ipc.invokeWithProjectSession(
    projectSession,
    'db:project-core-get',
    projectSession.projectPath,
  )
  if (core) {
    const configKeyMap = new Set<string>(entries.map(([key]) => (key === 'narrativePov' ? 'narrativePOV' : key)))
    const savedPatch = Object.fromEntries(
      Object.entries(configFieldsFromCore(core)).filter(([key]) => configKeyMap.has(key)),
    ) as Partial<NovelConfig>
    if (Object.keys(savedPatch).length > 0) {
      useProjectStore.getState().publishSavedNovelConfig(savedPatch, projectSession, 'none')
    }
    const changedArchFields = new Set(ARCH_CORE_FIELDS.filter(field => field in patch))
    if (changedArchFields.size > 0) {
      publishAdoptedArchitecture(core, changedArchFields, projectSession, `setting-promote-${randomUUID()}`)
    }
  }

  globalEventBus.emit('REFRESH_RESOURCE', {
    resources: ['all'],
    projectPath: projectSession.projectPath,
    projectSession,
  })
  return core
}
