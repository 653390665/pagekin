import { useState } from 'react'
import { FileUp } from 'lucide-react'
import { appErrorMessage, displayedErrorMessage } from '../../../i18n/app-errors'
import { routeModelId } from '../../../services/model-routing'
import { ipc } from '../../../services/ipc-client'
import { selectPlanningMaterials, type PlanningMaterial } from '../../../services/knowledge-service'
import {
  createPlanningMaterialCharacterExtractionWorkflow,
  createPlanningMaterialWorkflow,
} from '../../../services/workflows/planning-material-workflow'
import {
  commitPromotedSettingFields,
  extractSettingMaterialFieldsViaWorkflow,
} from '../../../services/workflows/setting-material-workflow'
import type { ModelProfile, ProjectSessionContext } from '../../../shared/ipc-channels'
import {
  NARRATIVE_POV_VALUES,
  PLOT_STRUCTURE_VALUES,
  SETTING_PROMOTION_FIELD_KEYS,
  SETTING_PROMOTION_FIELD_LABELS,
  type ExtractedSettingFields,
  type SettingPromotionFieldKey,
} from '../../../shared/setting-material-parser'
import { currentInterfaceLocale, useLocaleStore } from '../../../stores/locale-store'
import { navigate } from '../../../stores/navigation/navigation-intents'
import { useLLMStore } from '../../../stores/llm-store'
import { useProjectStore } from '../../../stores/project-store'
import { useWorkflowStore, workflowResourceConflictMessage } from '../../../stores/workflow-store'
import { captureProjectSession, isProjectSessionCurrent, isProjectSessionPath } from '../../project-session-gate'
import { InkDialog } from '../InkDialog'
import { POV_OPTIONS, STRUCTURE_OPTIONS } from '../setup/setup-fields'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'
import { NativeSelect } from '../../ui/NativeSelect'
import { Notice } from '../../ui/Notice'
import { SegmentedControl } from '../../ui/SegmentedControl'
import { toast } from '../../ui/Toast'

export type SettingImportMode = 'promote' | 'kb-only'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectKey: string
  initialMode?: SettingImportMode
  onCompleted?: () => void
}

interface PreviewState {
  materials: PlanningMaterial[]
  currentCore: Partial<Record<SettingPromotionFieldKey, string>>
  checked: Record<string, boolean>
  values: ExtractedSettingFields
  characterModelId: string | null
}

const CHOICE_MAP = new Map<string, readonly [string, string]>([
  ...STRUCTURE_OPTIONS,
  ...POV_OPTIONS,
])

function readCoreField(core: Record<string, unknown> | null, key: SettingPromotionFieldKey): string {
  if (!core) return ''
  const raw = core[key]
  return typeof raw === 'string' ? raw.trim() : ''
}

export function SettingMaterialImportDialog(props: Props) {
  const project = useProjectStore(state => state.currentProject)
  const session = captureProjectSession(project)
  if (!props.open || !session || !isProjectSessionPath(session, props.projectKey)) return null
  return (
    <SettingMaterialImportBody
      key={`${props.initialMode ?? 'promote'}:${session.leaseId}`}
      {...props}
      session={session}
    />
  )
}

function SettingMaterialImportBody({
  open,
  onOpenChange,
  initialMode = 'promote',
  onCompleted,
  session,
}: Props & { session: ProjectSessionContext }) {
  const { locale, text } = useLocaleStore()
  const [phase, setPhase] = useState<'select' | 'consent' | 'preview'>('select')
  const [mode, setMode] = useState<SettingImportMode>(initialMode)
  const [files, setFiles] = useState<PlanningMaterial[]>([])
  const [pastedTitle, setPastedTitle] = useState('')
  const [pastedText, setPastedText] = useState('')
  const [extractSettings, setExtractSettings] = useState(true)
  const [extractCharacters, setExtractCharacters] = useState(true)
  const [saveToKb, setSaveToKb] = useState(false)
  const [busy, setBusy] = useState(false)
  const [consent, setConsent] = useState<{ model: ModelProfile; materials: PlanningMaterial[] } | null>(null)
  const [preview, setPreview] = useState<PreviewState | null>(null)

  const assembleMaterials = (): PlanningMaterial[] => {
    const out = [...files]
    const trimmed = pastedText.trim()
    if (trimmed) {
      const name = pastedTitle.trim() || text('粘贴的设定资料.md', 'Pasted setting notes.md')
      out.push({ fileName: name, text: trimmed })
    }
    return out
  }

  const hasMaterials = files.length > 0 || pastedText.trim().length > 0

  const chooseFiles = async () => {
    if (busy) return
    setBusy(true)
    try {
      const selected = await selectPlanningMaterials()
      if (!isProjectSessionCurrent(session) || selected.length === 0) return
      setFiles(previous => {
        const byName = new Map(previous.map(item => [item.fileName, item]))
        for (const item of selected) byName.set(item.fileName, item)
        return [...byName.values()]
      })
    } catch (error) {
      if (isProjectSessionCurrent(session)) toast.error(appErrorMessage(currentInterfaceLocale(), error))
    } finally {
      if (isProjectSessionCurrent(session)) setBusy(false)
    }
  }

  const runKbOnly = async () => {
    const materials = assembleMaterials()
    if (materials.length === 0 || busy || !isProjectSessionCurrent(session)) return
    setBusy(true)
    try {
      const runId = await useWorkflowStore.getState().startWorkflow(
        createPlanningMaterialWorkflow({ projectSession: session, materials }, locale),
      )
      if (!isProjectSessionCurrent(session)) return
      const run = useWorkflowStore.getState().history.find(candidate => candidate.id === runId)
      if (run?.status === 'completed') {
        toast.success(text(
          '已仅存入知识库（起草正文与书童提问可查找，未改动架构与角色卡）',
          'Saved to Knowledge Base only. Drafting and companion can search it; Architecture and Cast are untouched.',
        ))
        onCompleted?.()
        onOpenChange(false)
      } else if (run?.error || run?.errorCode) {
        toast.error(displayedErrorMessage(
          currentInterfaceLocale(),
          run.errorCode ?? run.error,
          text('存入知识库失败，请检查资料或重试。', 'Could not save to the knowledge base. Check the materials and try again.'),
        ))
      }
    } catch (error) {
      if (isProjectSessionCurrent(session)) toast.error(appErrorMessage(currentInterfaceLocale(), error))
    } finally {
      if (isProjectSessionCurrent(session)) setBusy(false)
    }
  }

  const preparePromotionConsent = () => {
    const materials = assembleMaterials()
    if (materials.length === 0 || (!extractSettings && !extractCharacters)) {
      if (mode === 'promote' && !extractSettings && !extractCharacters && saveToKb) {
        void runKbOnly()
      }
      return
    }
    const modelId = routeModelId(extractSettings ? 'generate-field:core-outline' : 'planning-material-character-extraction')
    const model = useLLMStore.getState().models.find(candidate => candidate.id === modelId)
    if (!model) {
      toast.warning(text(
        '请先到设置 → 模型配置，添加并选择默认生成模型；所选资料已保留。',
        'Add and select a generation model in Settings → Models first. Your selected materials were kept.',
      ))
      return
    }
    setConsent({ model, materials })
    setPhase('consent')
  }

  const startCharacterWorkflow = (materials: PlanningMaterial[], modelId: string) => {
    const workflow = createPlanningMaterialCharacterExtractionWorkflow({
      projectSession: session,
      materials,
      generationModelId: modelId,
    }, locale)
    const conflict = useWorkflowStore.getState().getResourceConflict(workflow)
    if (conflict) {
      toast.warning(workflowResourceConflictMessage(locale, conflict.title))
      return
    }
    navigate({ kind: 'run', facet: 'tasks' })
    void useWorkflowStore.getState().startWorkflow(workflow, true)
  }

  const runConsentedExtraction = async () => {
    if (!consent || busy || !isProjectSessionCurrent(session)) return
    const { model, materials } = consent
    const currentModel = useLLMStore.getState().models.find(candidate => candidate.id === model.id)
    if (!currentModel || currentModel.baseUrl !== model.baseUrl || currentModel.modelName !== model.modelName) {
      toast.warning(text('模型配置已改变，请重新确认后发送。', 'The model configuration changed. Confirm again before sending.'))
      return
    }

    setBusy(true)
    try {
      if (!extractSettings) {
        if (saveToKb) {
          await useWorkflowStore.getState().startWorkflow(
            createPlanningMaterialWorkflow({ projectSession: session, materials }, locale),
          )
        }
        if (!isProjectSessionCurrent(session)) return
        onOpenChange(false)
        if (extractCharacters) {
          startCharacterWorkflow(materials, model.id)
        }
        return
      }

      const [coreRaw, extractedResult] = await Promise.all([
        ipc.invokeWithProjectSession(session, 'db:project-core-get', session.projectPath),
        extractSettingMaterialFieldsViaWorkflow({
          projectSession: session,
          materials,
          generationModelId: model.id,
          uiLocale: locale,
        }),
      ])
      if (!isProjectSessionCurrent(session)) return
      if (extractedResult.status !== 'completed') {
        setPhase('select')
        toast.warning(extractedResult.error
          ? displayedErrorMessage(
            currentInterfaceLocale(),
            extractedResult.error,
            text('设定字段提取未完成，请重试。', 'Setting extraction did not finish. Please retry.'),
          )
          : text('设定字段提取未完成，请重试。', 'Setting extraction did not finish. Please retry.'))
        return
      }

      const currentCore: Partial<Record<SettingPromotionFieldKey, string>> = {}
      const checked: Record<string, boolean> = {}
      const values: ExtractedSettingFields = {}
      for (const key of SETTING_PROMOTION_FIELD_KEYS) {
        const existing = readCoreField(coreRaw as unknown as Record<string, unknown> | null, key)
        currentCore[key] = existing
        const candidate = extractedResult.fields[key]
        if (candidate) {
          values[key] = candidate
          checked[key] = existing.length === 0
        }
      }
      setPreview({
        materials,
        currentCore,
        checked,
        values,
        characterModelId: extractCharacters ? model.id : null,
      })
      setPhase('preview')
    } catch (error) {
      if (isProjectSessionCurrent(session)) {
        setPhase('select')
        toast.error(appErrorMessage(currentInterfaceLocale(), error))
      }
    } finally {
      if (isProjectSessionCurrent(session)) setBusy(false)
    }
  }

  const confirmAndApplyPromotion = async () => {
    if (!preview || busy || !isProjectSessionCurrent(session)) return
    setBusy(true)
    try {
      const selectedPatch: ExtractedSettingFields = {}
      for (const key of SETTING_PROMOTION_FIELD_KEYS) {
        if (!preview.checked[key]) continue
        const value = preview.values[key]?.trim()
        if (value) selectedPatch[key] = value
      }
      const appliedCount = Object.keys(selectedPatch).length
      if (appliedCount > 0) {
        await commitPromotedSettingFields(selectedPatch, session)
      }
      if (!isProjectSessionCurrent(session)) return
      if (saveToKb) {
        await useWorkflowStore.getState().startWorkflow(
          createPlanningMaterialWorkflow({ projectSession: session, materials: preview.materials }, locale),
        )
      }
      if (!isProjectSessionCurrent(session)) return
      onCompleted?.()
      onOpenChange(false)
      if (appliedCount > 0) {
        toast.success(text(`已将 ${appliedCount} 项设定转正写入作品工作台`, `Promoted ${appliedCount} setting fields to your story workspace`))
      }
      if (preview.characterModelId) {
        startCharacterWorkflow(preview.materials, preview.characterModelId)
      }
    } catch (error) {
      if (isProjectSessionCurrent(session)) toast.error(appErrorMessage(currentInterfaceLocale(), error))
    } finally {
      if (isProjectSessionCurrent(session)) setBusy(false)
    }
  }

  const title = phase === 'consent'
    ? text('确认发送设定资料给模型', 'Confirm outbound setting extraction')
    : phase === 'preview'
      ? text('预览并确认转正字段', 'Review and confirm promoted fields')
      : text('导入设定资料', 'Import setting materials')

  const description = phase === 'consent'
    ? text('提取后所有字段都会先由你预览勾选，确认前不会改动作品里的任何设定。', 'All extracted fields will be previewed before any change is saved.')
    : phase === 'preview'
      ? text('空白栏默认勾选填入；已有内容的栏位默认不覆盖，可按需勾选或微调文本。', 'Empty fields are checked by default; existing fields stay untouched unless you check them.')
      : text('支持 .docx / .md / .txt 文件或直接粘贴，并可明确区分「转正写入架构/角色」或「仅存知识库参考」。', 'Supports .docx / .md / .txt files or pasted text. Choose between promoting to Architecture/Cast or saving to Knowledge Base only.')

  const extractedKeys = preview
    ? SETTING_PROMOTION_FIELD_KEYS.filter(key => key in preview.values)
    : []

  const footer = phase === 'consent'
    ? (
      <>
        <Button key="back" variant="secondary" disabled={busy} onClick={() => setPhase('select')}>{text('返回', 'Back')}</Button>
        <Button key="send" variant="primary" disabled={busy} onClick={event => { if (event.detail <= 1) void runConsentedExtraction() }}>
          {busy ? text('正在识别字段…', 'Extracting…') : text('发送并识别', 'Send and extract')}
        </Button>
      </>
    )
    : phase === 'preview'
      ? (
        <>
          <Button key="back-select" variant="secondary" disabled={busy} onClick={() => setPhase('select')}>{text('重选资料', 'Reselect')}</Button>
          <Button key="cancel" variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>{text('取消', 'Cancel')}</Button>
          <Button key="commit" variant="primary" disabled={busy} onClick={() => void confirmAndApplyPromotion()}>
            {busy ? text('正在写入…', 'Applying…') : preview?.characterModelId ? text('确认写入并继续提取角色卡', 'Confirm & extract characters') : text('确认写入已选设定', 'Confirm & apply')}
          </Button>
        </>
      )
      : (
        <>
          <Button key="close" variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>{text('取消', 'Cancel')}</Button>
          {mode === 'kb-only'
            ? (
              <Button key="save-kb" variant="primary" disabled={busy || !hasMaterials} onClick={() => void runKbOnly()}>
                {busy ? text('存入中…', 'Saving…') : text('仅存入知识库', 'Save to Knowledge Base')}
              </Button>
            )
            : (
              <Button key="next-promote" variant="primary" disabled={busy || !hasMaterials || (!extractSettings && !extractCharacters && !saveToKb)} onClick={preparePromotionConsent}>
                {busy ? text('处理中…', 'Working…') : !extractSettings && !extractCharacters ? text('存入知识库', 'Save to Knowledge Base') : text('下一步：识别并预览…', 'Next: extract & preview…')}
              </Button>
            )}
        </>
      )

  return (
    <InkDialog
      open={open}
      onOpenChange={next => { if (!busy) onOpenChange(next) }}
      keepOnOutsideClick
      title={title}
      description={description}
      footer={footer}
    >
      <div className="arch-dialog">
        {phase === 'select' && (
          <>
            <SegmentedControl<SettingImportMode>
              label={text('资料用途', 'Material destination')}
              value={mode}
              onChange={setMode}
              options={[
                { value: 'promote', label: text('提取并转正到架构 / 角色', 'Promote to Architecture / Cast') },
                { value: 'kb-only', label: text('仅作参考存入知识库', 'Save to Knowledge Base only') },
              ]}
            />
            <p className="text-xs text-[var(--ink-2)]">
              {mode === 'promote'
                ? text(
                  '适合世界观白皮书、大纲、核心机制与人物小传。提取后先预览确认，再写入架构与角色正卡。',
                  'Best for worldbuilding whitepapers, outlines, core hooks, and character sheets. Previewed before saving.',
                )
                : text(
                  '适合怪谈/遗物图鉴、副本档案、拆书报告等参考资料。直接存进知识库供写作和书童查阅，不改动架构与角色。',
                  'Best for lore compendiums, boss/relic archives, and reference notes. Drafting and companion retrieve from it without modifying Architecture or Cast.',
                )}
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void chooseFiles()}>
                <FileUp size={14} aria-hidden />
                {text('选择文件（.docx / .md / .txt）', 'Choose files (.docx / .md / .txt)')}
              </Button>
              {files.length > 0 && (
                <Button variant="text" size="sm" disabled={busy} onClick={() => setFiles([])}>
                  {text('清除文件', 'Clear files')}
                </Button>
              )}
            </div>
            {files.length > 0 && (
              <p className="text-xs text-[var(--ink-2)]">
                {text(`已选 ${files.length} 份：`, `Selected ${files.length}: `)}
                {files.map(item => item.fileName).join(text('、', ', '))}
              </p>
            )}

            <div className="flex flex-col gap-2">
              <Input
                value={pastedTitle}
                onChange={event => setPastedTitle(event.target.value)}
                disabled={busy}
                aria-label={text('粘贴资料标题（可选）', 'Pasted material name (optional)')}
                placeholder={text('粘贴文本标题（可选，例如：深渊糖果机制）', 'Optional title for pasted text')}
              />
              <textarea
                className="pi-input w-full"
                rows={5}
                disabled={busy}
                aria-label={text('粘贴设定或参考资料正文', 'Paste setting or reference material')}
                placeholder={text('也可以直接把世界观、大纲或设定文本粘贴在这里…', 'Or paste worldbuilding, outline, or setting text directly here…')}
                value={pastedText}
                onChange={event => setPastedText(event.target.value)}
              />
            </div>

            {mode === 'promote' && (
              <div className="flex flex-col gap-1.5 text-xs text-[var(--ink)]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={extractSettings} disabled={busy} onChange={event => setExtractSettings(event.target.checked)} />
                  <span>{text('提取核心设定与架构（核心大纲 / 金手指 / 世界观 / 故事前提 / 情节大纲 / 文风）', 'Extract setup & architecture (outline / hook / world / premise / style)')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={extractCharacters} disabled={busy} onChange={event => setExtractCharacters(event.target.checked)} />
                  <span>{text('同时提取角色卡候选（含重要度与完整 Markdown 档案）', 'Also extract character card candidates (with importance & full dossier)')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={saveToKb} disabled={busy} onChange={event => setSaveToKb(event.target.checked)} />
                  <span>{text('同时保留资料原文到知识库（写正文与书童按需检索）', 'Also save source copies into Knowledge Base for drafting retrieval')}</span>
                </label>
              </div>
            )}
          </>
        )}

        {phase === 'consent' && consent && (
          <Notice tone="info" title={text('即将把以下资料发送给生成模型', 'Materials will be sent to your generation model')}>
            <div className="flex flex-col gap-1 text-xs">
              <p>{text(`模型：${consent.model.name} (${consent.model.modelName})`, `Model: ${consent.model.name} (${consent.model.modelName})`)}</p>
              <p>{text(`端点：${consent.model.baseUrl}`, `Endpoint: ${consent.model.baseUrl}`)}</p>
              <p>{text(`资料份数：${consent.materials.length} 份（${consent.materials.map(item => item.fileName).join('、')}）`, `Materials: ${consent.materials.length} (${consent.materials.map(item => item.fileName).join(', ')})`)}</p>
            </div>
          </Notice>
        )}

        {phase === 'preview' && preview && (
          <>
            {extractedKeys.length === 0
              ? (
                <Notice tone="info" title={text('资料里未识别到可直接转正的设定或架构字段', 'No direct setup or architecture fields were matched')}>
                  {text('如果你主要是提取角色卡或保留资料进知识库，可以直接点击下方确认继续。', 'You can still continue below to save into Knowledge Base or extract character cards.')}
                </Notice>
              )
              : (
                <div className="arch-steps max-h-[52vh] overflow-y-auto">
                  {extractedKeys.map(key => {
                    const existing = preview.currentCore[key] ?? ''
                    const hasExisting = existing.length > 0
                    const value = preview.values[key] ?? ''
                    const isChecked = Boolean(preview.checked[key])
                    return (
                      <div key={key} className="arch-step">
                        <div className="arch-step-row">
                          <label className="flex items-center gap-2 text-xs font-medium text-[var(--ink)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={busy}
                              onChange={event => {
                                const nextChecked = event.target.checked
                                setPreview(prev => prev ? { ...prev, checked: { ...prev.checked, [key]: nextChecked } } : prev)
                              }}
                            />
                            <span>{text(...SETTING_PROMOTION_FIELD_LABELS[key])}</span>
                          </label>
                          <span className="arch-mark" data-mark={hasExisting ? 'overwrite' : 'keep'}>
                            {hasExisting ? text('已有内容 · 勾选将覆盖', 'Existing · check to replace') : text('空白 · 将填入', 'Empty · will fill')}
                          </span>
                        </div>
                        {hasExisting && (
                          <p className="text-[11px] text-[var(--ink-3)] line-clamp-2">
                            {text('当前内容：', 'Current: ')}
                            {CHOICE_MAP.get(existing) ? text(...CHOICE_MAP.get(existing)!) : existing}
                          </p>
                        )}
                        {key === 'plotStructure'
                          ? (
                            <NativeSelect
                              aria-label={text(...SETTING_PROMOTION_FIELD_LABELS[key])}
                              value={value}
                              disabled={busy}
                              onChange={event => setPreview(prev => prev ? { ...prev, values: { ...prev.values, [key]: event.target.value } } : prev)}
                            >
                              {PLOT_STRUCTURE_VALUES.map(option => (
                                <option key={option} value={option}>
                                  {CHOICE_MAP.get(option) ? text(...CHOICE_MAP.get(option)!) : option}
                                </option>
                              ))}
                            </NativeSelect>
                          )
                          : key === 'narrativePov'
                            ? (
                              <NativeSelect
                                aria-label={text(...SETTING_PROMOTION_FIELD_LABELS[key])}
                                value={value}
                                disabled={busy}
                                onChange={event => setPreview(prev => prev ? { ...prev, values: { ...prev.values, [key]: event.target.value } } : prev)}
                              >
                                {NARRATIVE_POV_VALUES.map(option => (
                                  <option key={option} value={option}>
                                    {CHOICE_MAP.get(option) ? text(...CHOICE_MAP.get(option)!) : option}
                                  </option>
                                ))}
                              </NativeSelect>
                            )
                            : (
                              <textarea
                                className="pi-input w-full text-xs"
                                rows={key === 'worldbuilding' || key === 'synopsis' || key === 'premise' ? 5 : 3}
                                aria-label={text(...SETTING_PROMOTION_FIELD_LABELS[key])}
                                value={value}
                                disabled={busy}
                                onChange={event => setPreview(prev => prev ? { ...prev, values: { ...prev.values, [key]: event.target.value } } : prev)}
                              />
                            )}
                      </div>
                    )
                  })}
                </div>
              )}
          </>
        )}
      </div>
    </InkDialog>
  )
}
