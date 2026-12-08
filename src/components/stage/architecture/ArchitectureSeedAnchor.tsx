import { useId, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Lightbulb, LoaderCircle } from 'lucide-react'

import type { GeneratableField } from '../../../services/workflows/commands/generate-field.command'
import type { ArchStepKey } from '../../../services/architecture-step-selection'
import type { NovelConfig } from '../../../shared/ipc-channels'
import { configText } from '../../../shared/novel-config-ai-sources'
import { useEditorStore } from '../../../stores/editor-store'
import { useLocaleStore } from '../../../stores/locale-store'
import { CONFIG_DRAFT_TAB, getProjectEditorDraft, parseProjectEditorDraftLedger } from '../../../stores/project-editor-draft-ledger'
import { Button } from '../../ui/Button'
import { FieldSkillPicker } from '../setup/FieldSkillPicker'
import {
  AiButton,
  BrainstormPanel,
  GenerateError,
  type NovelConfigFormHandle,
} from '../setup/SetupFieldControls'
import { OUTLINE_FIELD_PURPOSE, SHEET_FIELDS, SHEET_FIELD_PURPOSE } from '../setup/setup-fields'
import { useModelMissing } from '../use-model-missing'
import './architecture-anchor.css'

type AnchorFieldKey = 'coreOutline' | 'goldenFinger' | 'worldSetting'

interface AnchorFieldSpec {
  id: AnchorFieldKey
  label: readonly [string, string]
  placeholder: readonly [string, string]
  desc: readonly [string, string]
  purpose: string
  rows: number
  supportsBrainstorm?: boolean
}

const SHEET_BY_ID = new Map(SHEET_FIELDS.map(field => [field.id, field]))

function sheetSpec(id: 'goldenFinger' | 'worldSetting', rows: number): AnchorFieldSpec {
  const sheet = SHEET_BY_ID.get(id)
  return {
    id,
    label: sheet?.name ?? (id === 'goldenFinger' ? ['金手指', 'Core hook'] : ['世界观 · 底稿', 'World · authored']),
    placeholder: sheet?.placeholder ?? ['', ''],
    desc: sheet?.desc ?? ['', ''],
    purpose: SHEET_FIELD_PURPOSE[id] ?? '',
    rows,
  }
}

const ANCHOR_SPECS_BY_SECTION: Partial<Record<ArchStepKey, readonly AnchorFieldSpec[]>> = {
  premise: [
    {
      id: 'coreOutline',
      label: ['核心大纲', 'Core outline'],
      placeholder: [
        '写下故事的主线冲突、核心反转或结局去向，作为 AI 展开故事前提的起点。',
        'Write the main conflict, core twist, or ending direction as the starting seed for the premise.',
      ],
      desc: [
        '几句话就够。不填也可以先让 AI 生成一版故事前提。',
        'A few sentences are enough; or leave blank and let AI draft the premise directly.',
      ],
      purpose: OUTLINE_FIELD_PURPOSE,
      rows: 3,
      supportsBrainstorm: true,
    },
    sheetSpec('goldenFinger', 2),
  ],
  worldbuilding: [
    sheetSpec('worldSetting', 3),
  ],
}

export interface ArchitectureSeedAnchorProps {
  sectionKey: ArchStepKey
  projectKey: string
  form: NovelConfigFormHandle
  sectionFilled?: boolean
  sectionReady?: boolean
  onRequestGenerate: (field: GeneratableField, label: string) => void
}

/**
 * 架构卡片内的可折叠「作者灵感锚点 / 世界观锚点」：
 * 底层仍读写 `project_core` 中的 `core_outline` / `golden_finger` / `world_setting`，
 * 避免“设定页填一遍、架构页再生成一遍”的心智割裂。
 */
export default function ArchitectureSeedAnchor({
  sectionKey,
  projectKey,
  form,
  sectionFilled = false,
  sectionReady = true,
  onRequestGenerate,
}: ArchitectureSeedAnchorProps) {
  const text = useLocaleStore(s => s.text)
  const modelMissing = useModelMissing('planning')
  const draftLedgerRaw = useEditorStore(s => s.draftLedgers[CONFIG_DRAFT_TAB.id])
  const baseId = useId()

  const specs = ANCHOR_SPECS_BY_SECTION[sectionKey]
  const { config } = form
  const hasContent = Boolean(
    specs && config && specs.some(spec => configText(config[spec.id]).trim().length > 0),
  )
  const hasBrainstorm = sectionKey === 'premise' && form.brainstormResult?.field === 'coreOutline'

  const [manualExpanded, setManualExpanded] = useState<boolean | null>(null)
  const [prevHasContent, setPrevHasContent] = useState(hasContent)
  if (hasContent !== prevHasContent) {
    setPrevHasContent(hasContent)
    if (hasContent) {
      // 外部（如 AI 助手 propose_novel_config 或单栏生成）写入了新内容 → 自动展开露出。
      setManualExpanded(true)
    }
  }

  const anchorDirty = useMemo(() => {
    if (!specs) return false
    const draft = getProjectEditorDraft(parseProjectEditorDraftLedger<NovelConfig>(draftLedgerRaw), projectKey)
    if (!draft) return form.dirty
    const fieldsChanged = specs.some(
      spec => configText(draft.draftValue[spec.id]) !== configText(draft.baseValue[spec.id]),
    )
    return fieldsChanged || form.dirty
  }, [draftLedgerRaw, projectKey, form.dirty, specs])

  if (!specs || !config) return null

  const expanded = manualExpanded ?? ((sectionReady && !sectionFilled && hasContent) || hasBrainstorm)
  const aiReason = modelMissing ? text('先在设置里添加 AI 模型', 'Add an AI model in Settings first') : null
  const panelTitle = sectionKey === 'premise'
    ? text('作者灵感锚点（可选）', 'Author story anchors (optional)')
    : text('作者世界观锚点（可选）', 'Author worldbuilding anchors (optional)')
  const filledCount = specs.filter(spec => configText(config[spec.id]).trim().length > 0).length
  const statusLabel = filledCount > 0
    ? text(`已填 ${filledCount} 项`, `${filledCount} filled`)
    : text('空置 · 可按需展开填写', 'Optional · expand to jot seeds')

  return (
    <div className="arch-anchor" data-arch-anchor={sectionKey} data-expanded={expanded || undefined}>
      <div className="arch-anchor-bar">
        <button
          type="button"
          className="arch-anchor-toggle"
          aria-expanded={expanded}
          onClick={() => setManualExpanded(!expanded)}
        >
          {expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
          <span className="arch-anchor-title">{panelTitle}</span>
          <span className="arch-anchor-meta">{statusLabel}</span>
        </button>
        {(anchorDirty || form.saveOutcome === 'failed') && (
          <Button
            variant="text"
            size="sm"
            disabled={form.saving}
            onClick={() => void form.save()}
          >
            {form.saving ? text('正在保存…', 'Saving…') : text('保存锚点', 'Save anchors')}
          </Button>
        )}
      </div>

      {form.saveOutcome === 'failed' && (
        <p className="stage-setup-error" role="alert">
          {text('锚点没能保存到磁盘，内容仍在当前页，请再试一次。', 'Could not save anchors. Your text stays on this page; try saving again.')}
        </p>
      )}

      {expanded && (
        <div className="arch-anchor-body">
          {specs.map((spec) => {
            const fieldId = `${baseId}-${spec.id}`
            const value = configText(config[spec.id])
            const label = text(...spec.label)
            const brainstormBusy = form.generatingField === spec.id
            const outline = value
            return (
              <div key={spec.id} className="arch-anchor-field" data-anchor-field={spec.id}>
                <div className="arch-anchor-field-head">
                  <label className="arch-anchor-field-label" htmlFor={fieldId}>{label}</label>
                  <div className="arch-anchor-field-actions">
                    {spec.supportsBrainstorm && !outline.trim() && (
                      <Button
                        variant="text"
                        size="sm"
                        data-brainstorm
                        disabled={aiReason !== null || form.generatingField !== null}
                        onClick={() => { void form.generateField('coreOutline', 'brainstorm') }}
                      >
                        {brainstormBusy
                          ? <LoaderCircle size={13} className="stage-update-spin" aria-hidden="true" />
                          : <Lightbulb size={13} aria-hidden="true" />}
                        {brainstormBusy ? text('正在想几个方向…', 'Thinking of directions…') : text('我还没想法', 'Need an idea?')}
                      </Button>
                    )}
                    <AiButton
                      field={spec.id}
                      label={label}
                      form={form}
                      disabledReason={aiReason}
                      onRequest={() => onRequestGenerate(spec.id, label)}
                    />
                  </div>
                </div>

                {spec.supportsBrainstorm && form.brainstormResult?.field === 'coreOutline' && (
                  <BrainstormPanel
                    text={form.brainstormResult.text}
                    onUse={(draft) => { form.update('coreOutline', draft); form.clearBrainstorm() }}
                    onDismiss={form.clearBrainstorm}
                  />
                )}

                <textarea
                  id={fieldId}
                  className="arch-anchor-input"
                  rows={spec.rows}
                  value={value}
                  placeholder={text(...spec.placeholder)}
                  onChange={event => form.update(spec.id, event.target.value)}
                />
                <p className="arch-anchor-field-desc">{text(...spec.desc)}</p>
                <FieldSkillPicker purpose={spec.purpose} />
                <GenerateError field={spec.id} label={label} form={form} />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
