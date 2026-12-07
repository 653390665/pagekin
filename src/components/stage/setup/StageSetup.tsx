import { useId, useState } from 'react'
import { ArrowRight, Lightbulb, LoaderCircle, Sparkles } from 'lucide-react'
import type { NovelConfig } from '../../../shared/ipc-channels'
import { countDraftUnits } from '../../../shared/draft-units'
import {
  DEFAULT_NARRATIVE_THREAD_DORMANT_THRESHOLD,
  MAX_NARRATIVE_THREAD_DORMANT_THRESHOLD,
  MIN_NARRATIVE_THREAD_DORMANT_THRESHOLD,
  resolveNarrativeThreadDormantThreshold,
} from '../../../shared/narrative-thread'
import { resolveWritingLanguage, type WritingLanguage } from '../../../shared/writing-language'
import { aiSourceOf, configText, type AiSources } from '../../../shared/novel-config-ai-sources'
import { SHEET_FIELD_PURPOSE } from './setup-fields'
import { FieldSkillPicker } from './FieldSkillPicker'
import { useArchitectureOwnership, type ArchitectureOwnership } from './use-architecture-ownership'
import { sameProjectPathKey } from '../../../shared/project-session-context'
import { generationReplacesField } from '../../../services/workflows/novel-config-expansion'
import type { GeneratableField } from '../../../services/workflows/commands/generate-field.command'
import { useEditorStore } from '../../../stores/editor-store'
import { useLayoutStore } from '../../../stores/layout-store'
import { currentInterfaceLocale, useLocaleStore } from '../../../stores/locale-store'
import { displayedErrorMessage } from '../../../i18n/app-errors'
import { navigate } from '../../../stores/navigation/navigation-intents'
import { missingSetup, type SetupField } from '../../../stores/navigation/stage-progress'
import { useProjectStore } from '../../../stores/project-store'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { configFieldsSkippedByExpansion, configFieldsToExpand, startConfigGeneration } from '../../dialogs/config-generation'
import { AUDIENCE_EN, GENRE_EN } from '../../editor/novel-config-labels'
import { NOVEL_GENRES, novelConfigSessionKey, useNovelConfigForm } from '../../editor/use-novel-config-form'
import { captureProjectSession } from '../../project-session-gate'
import { Button } from '../../ui/Button'
import { InkDialog } from '../InkDialog'
import ModelMissingNotice from '../ModelMissingNotice'
import { commandLabel } from '../shortcut-keys'
import { useModelMissing } from '../use-model-missing'
import { ONE_MISSING_HINT, OUTLINE_FIELD_PURPOSE, POV_OPTIONS, REQUIRED_NAMES, SHEET_FIELDS, STRUCTURE_OPTIONS, type SheetField } from './setup-fields'
import { pluralEn } from '../../../shared/plural-en'

type Form = ReturnType<typeof useNovelConfigForm>
type SheetMark = 'empty' | 'ai-filled' | 'ai-expanded' | null


function sheetMark(config: NovelConfig, aiSources: AiSources | undefined, field: SheetField['id']): SheetMark {
  if (!configText(config[field]).trim()) return 'empty'
  const source = aiSourceOf(config, aiSources, field)
  return source ? `ai-${source}` : null
}

/** 作者此刻在哪：活动标签、书房还是作品、设置页开没开。 */
function authorPlace(): string {
  const { sidebarView, settingsOpen } = useLayoutStore.getState()
  return JSON.stringify([useEditorStore.getState().activeTabId, sidebarView, settingsOpen])
}

export default function StageSetup({ projectKey }: { projectKey: string }) {
  const currentProject = useProjectStore(s => s.currentProject)
  return <SetupSession key={novelConfigSessionKey(currentProject, projectKey)} projectKey={projectKey} />
}

/** 数字框允许暂时为空，失焦时回退到默认值。 */
function NumberInput({ id, value, fallback, min, max, label, onChange }: {
  id?: string
  value: number | ''
  fallback: number
  min: number
  max?: number
  label: string
  onChange: (value: number | '') => void
}) {
  return (
    <input
      id={id}
      className="stage-setup-num-input"
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      aria-label={label}
      value={value}
      onChange={event => onChange(event.target.value === '' ? '' : Number.parseInt(event.target.value, 10))}
      onBlur={() => { if (!(Number(value) >= min)) onChange(fallback) }}
    />
  )
}

/** 不可用按钮的原因藏在旁边，读屏用户聚焦按钮时能听到；看得见的原因在页面别处（缺模型提示条、必填标记）。 */
function DisabledReason({ id, reason }: { id: string; reason: string | null }) {
  return reason ? <span id={id} className="stage-visually-hidden">{reason}</span> : null
}

function AiButton({ field, label, form, disabledReason, onRequest }: { field: GeneratableField; label: string; form: Form; disabledReason: string | null; onRequest: () => void }) {
  const text = useLocaleStore(s => s.text)
  const reasonId = useId()
  const busy = form.generatingField === field
  const reason = disabledReason ?? (form.generatingField !== null && !busy ? text('正在生成另一项，完成后再试', 'Another field is generating. Try again when it finishes') : null)
  return (
    <>
      <Button
        variant="text"
        size="sm"
        className="stage-setup-ai"
        disabled={reason !== null || busy}
        aria-describedby={reason ? reasonId : undefined}
        aria-label={text(`AI 生成「${label}」`, `Generate “${label}” with AI`)}
        onClick={onRequest}
      >
        {busy ? <LoaderCircle size={13} className="stage-update-spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
        {busy ? text('生成中…', 'Generating…') : text('AI 生成', 'Generate')}
      </Button>
      <DisabledReason id={reasonId} reason={reason} />
    </>
  )
}

/** 单项 AI 生成失败时写在那一项下面，直到下次生成。 */
function GenerateError({ field, label, form }: { field: GeneratableField; label: string; form: Form }) {
  const text = useLocaleStore(s => s.text)
  if (form.generateError?.field !== field) return null
  const reason = displayedErrorMessage(currentInterfaceLocale(), form.generateError.message)
  return (
    <p className="stage-setup-error" role="alert">
      {text(`「${label}」没有生成：${reason}。原来的内容没有改动。`, `“${label}” was not generated: ${reason}. Nothing was changed.`)}
    </p>
  )
}

/** 还空着的必填项写「必填」；alert 时（作者离开了空着的这一项，或只差这一项）转成危险色。 */
function RequiredLabel({ htmlFor, id, name, missing, alert }: { htmlFor?: string; id?: string; name: string; missing: boolean; alert: boolean }) {
  const text = useLocaleStore(s => s.text)
  return (
    <label className="stage-setup-label" htmlFor={htmlFor} id={id} data-missing={(missing && alert) || undefined}>
      {name}
      {missing && <span className="stage-setup-required-mark">{text(' · 必填', ' · required')}</span>}
    </label>
  )
}

/**
 * 「我还没想法」的候选面板。
 *
 * 三条设计约束：
 *
 * 1. **不自动填入核心大纲。** 作者此刻还没决定写什么，直接填会让他
 *    以为「AI 已经替我定了」。给候选、让他挑。
 * 2. **提供「用这个」而不是让他手抄。** 候选是多段文本，抄一遍没有意义。
 * 3. **说明下一步。** 选定之后还要再点一次「AI 生成」，才会按它补全其余设定。
 */
function BrainstormPanel({ text: content, onUse, onDismiss }: {
  text: string
  onUse: (draft: string) => void
  onDismiss: () => void
}) {
  const text = useLocaleStore(s => s.text)
  /*
   * 把候选拆成「方向块」。
   *
   * 模型输出的分隔符不固定（`1.` / `一、` / `###` / 空行），所以不猜结构，
   * 只按空行切块；每块至少两行才认作一个方向，剩下的并回最后一块。
   * 拆不出来就整段当一个方向——不为了好看去猜。
   */
  const blocks = content
    .split(/\n{2,}/u)
    .map(block => block.trim())
    .filter(Boolean)
  const directions = blocks.length >= 2 ? blocks : [content.trim()]

  return (
    <div className="stage-setup-brainstorm" data-brainstorm-panel>
      <div className="stage-setup-brainstorm-head">
        <Lightbulb size={14} aria-hidden />
        <strong>{text('几个方向，挑一个', 'A few directions — pick one')}</strong>
        <span className="flex-1" />
        <Button variant="text" size="sm" onClick={onDismiss}>{text('关掉', 'Dismiss')}</Button>
      </div>
      <p className="stage-setup-brainstorm-hint">
        {text(
          '这些还不是大纲。选定一个会写进核心大纲；然后点「AI 生成」才会按它补全其余设定。',
          'These are not an outline yet. Picking one writes it into the core outline; the rest of the setup is filled only when you generate again.',
        )}
      </p>
      <ul className="stage-setup-brainstorm-list">
        {directions.map((block, index) => (
          <li key={index} className="stage-setup-brainstorm-item">
            <pre className="stage-setup-brainstorm-text">{block}</pre>
            <Button variant="secondary" size="sm" onClick={() => onUse(block)}>
              {text('用这个', 'Use this')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SheetMarkLabel({ mark }: { mark: SheetMark }) {
  const text = useLocaleStore(s => s.text)
  if (!mark) return null
  if (mark === 'empty') return <span className="stage-setup-mark" data-mark={mark}>{text('未填', 'Empty')}</span>
  return (
    <span className="stage-setup-mark" data-mark={mark} data-ai>
      <Sparkles size={12} aria-hidden="true" />
      {mark === 'ai-filled' ? text('AI 填写', 'AI-written') : text('AI 扩写', 'AI-expanded')}
    </span>
  )
}

function SheetRow({ field, config, aiSources, form, aiReason, onRequest, ownership }: {
  field: SheetField
  config: NovelConfig
  aiSources: AiSources | undefined
  form: Form
  aiReason: string | null
  onRequest: (field: GeneratableField, label: string) => void
  ownership: ArchitectureOwnership
}) {
  const text = useLocaleStore(s => s.text)
  const controlId = useId()
  const descId = useId()
  const name = text(...field.name)
  const mark = sheetMark(config, aiSources, field.id)
  return (
    <div className="stage-setup-row" data-empty={mark === 'empty' || undefined}>
      <div className="stage-setup-row-side">
        <label className="stage-setup-row-name" htmlFor={controlId}>{name}</label>
        <SheetMarkLabel mark={mark} />
      </div>
      <div className="stage-setup-row-main">
        {/* 骨架永远可编辑：它是作者拍板的东西，不能被 AI 的产物锁住。 */}
        <textarea
          id={controlId}
          className="stage-setup-row-input"
          rows={1}
          value={configText(config[field.id])}
          placeholder={text(...field.placeholder)}
          aria-describedby={descId}
          onChange={event => form.update(field.id, event.target.value)}
        />
        <p id={descId} className="stage-setup-row-desc">{text(...field.desc)}</p>
        {/*
          * 架构已经展开过时，只加一行说明 + 去向，不锁定、不覆盖。
          *
          * 以前这里是 readOnly 锁定，但框里显示的仍是设定页自己的值
          * （可能是空的）——作者看到「一个空盒子，锁着，写着由架构页维护」，
          * 比不提示更困惑，而且看不到自己写过的骨架。
          *
          * 现在骨架一直在、一直能改；提示只负责说清「完整版在哪」。
          *
          * 文案必须按**这一栏是否为空**分叉：
          *   骨架非空 → 「已据此展开」，指代成立
          *   骨架为空 → 不能说「据此」——空栏不可能展开出任何东西。
          *     那种完整版来自更早写过、后来被删掉的骨架，或者来自「（未填写）」
          *     占位生成的内容。说清这一点，作者才不会误以为自己的内容丢了。
          */}
        {ownership.ownedByArchitecture && (
          <p className="stage-setup-row-desc" data-arch-expanded>
            {configText(config[field.id]).trim()
              ? text(
                `架构页已据此展开完整版（${ownership.archChars} 字），正文用的是那份。这里改的是底稿，改完建议重新生成架构。`,
                `The Architecture page has already expanded a full version (${ownership.archChars} characters), which is what drafting uses. Edits here change the authored draft — regenerate architecture afterwards.`,
              )
              : text(
                `架构页已有一份完整版（${ownership.archChars} 字），但它不是从这一栏展开的——这一栏现在是空的。正文用的是架构那份；想从自己的底稿重新展开，先在这里写下来再重新生成架构。`,
                `The Architecture page already holds a full version (${ownership.archChars} characters), but it was not expanded from this field — this field is empty now. Drafting uses the Architecture version; to rebuild from your own draft, write it here first and regenerate architecture.`,
              )}
          </p>
        )}
        {/*
          * 这一步「AI 生成」时用哪份 Skill。
          *
          * 放在字段本人而不是设置页：设置页那 38 个下拉里，
          * 「重算单个字段」看不出它对应界面上哪个输入框。
          * 这里的绑定是唯一的入口（设置页不再显示 generate-field 那两行）。
          */}
        {SHEET_FIELD_PURPOSE[field.id] && <FieldSkillPicker purpose={SHEET_FIELD_PURPOSE[field.id]} />}
        {field.aiField && <GenerateError field={field.aiField} label={name} form={form} />}
      </div>
      <div className="stage-setup-row-act">
        {field.aiField && <AiButton field={field.aiField} label={name} form={form} disabledReason={aiReason} onRequest={() => onRequest(field.aiField!, name)} />}
      </div>
    </div>
  )
}

/** 下拉的值不在选项里（旧数据或坏数据）时，把原值作为一项留着，不悄悄显示成第一项。 */
function OptionSelect<V extends string>({ id, value, options, onChange }: {
  id: string
  value: unknown
  options: readonly (readonly [V, readonly [string, string]])[]
  onChange: (value: V) => void
}) {
  const text = useLocaleStore(s => s.text)
  const current = configText(value) || options[0][0]
  return (
    <select id={id} className="stage-select" value={current} onChange={event => onChange(event.target.value as V)}>
      {!options.some(([option]) => option === current) && <option value={current}>{current}</option>}
      {options.map(([option, label]) => <option key={option} value={option}>{text(...label)}</option>)}
    </select>
  )
}

function SetupSession({ projectKey }: { projectKey: string }) {
  const text = useLocaleStore(s => s.text)
  const form = useNovelConfigForm(projectKey)
  const currentProject = useProjectStore(s => s.currentProject)
  const aiSources = useProjectStore(s => s.currentProject?.aiSources)
  const modelMissing = useModelMissing('planning')
  const filling = useWorkflowStore(s => s.activeRuns.some(run => run.type === 'config_generation' && sameProjectPathKey(run.projectPath, projectKey)))
  const [expandFields, setExpandFields] = useState<string[] | null>(null)
  /** 补全会**跳过**的字段（骨架/核心大纲）——有作者内容时用来说明「这两栏不会动」。 */
  const [expandSkipped, setExpandSkipped] = useState<string[]>([])
  /**
   * 替换确认：这一栏有作者内容、而这一次生成会整段替换它时，先问一句。
   *
   * 为什么必须有：替换是破坏性的，而追加（底部一键）反而有确认框。
   * 越安全的操作越啰嗦、越危险的操作越沉默，是反的。
   */
  const [replaceConfirm, setReplaceConfirm] = useState<{ field: GeneratableField; label: string; chars: number } | null>(null)
  /**
   * 追加确认：这一栏有内容、而这一次生成会**追加**到原文后面时，先说一句。
   *
   * 为什么追加也要说：替换至少会弹框，追加原来完全不提示。作者第二次点
   * 「AI 生成」想「重写一批配角」，实际得到的是「旧档案 + 新档案」，
   * 而界面什么都没说——他会以为生成失败了，或者以为模型只写了一半。
   *
   * 没有做成「替换 / 追加」二选一：那要改命令签名与写回逻辑，
   * 风险大于收益。先把「会发生什么」说清楚，作者不满意可以手动清空再生成。
   */
  const [appendConfirm, setAppendConfirm] = useState<{ field: GeneratableField; label: string; chars: number } | null>(null)
  const [left, setLeft] = useState<ReadonlySet<SetupField>>(() => new Set())
  const baseId = useId()
  const hintId = useId()
  const lengthId = useId()
  const fillReasonId = useId()
  // Hook 必须在 `if (!config)` 之前调用，否则违反 Hooks 顺序。
  const ownershipOf = useArchitectureOwnership(projectKey)

  const { config } = form
  if (!config) {
    return (
      <div className="stage-setup stage-setup--empty">
        <p className="stage-setup-lede">{form.projectMatches
          ? text('正在读取设定…', 'Loading setup…')
          : text('这个标签属于另一部作品，切回那部作品后再继续。', 'This tab belongs to another book. Switch back to it to continue.')}</p>
      </div>
    )
  }

  const missing = missingSetup(config)
  const isMissing = (field: SetupField) => missing.includes(field)
  const alert = (field: SetupField) => missing.length === 1 || left.has(field)
  const leave = (field: SetupField) => {
    if (isMissing(field) && !left.has(field)) setLeft(previous => new Set(previous).add(field))
  }
  const hint = missing.length === 0
    ? text('设定已齐，可以往下走', 'Setup is complete. Ready for the next step.')
    : missing.length === 1
      ? text(...ONE_MISSING_HINT[missing[0]])
      : text(`还差 ${missing.length} 项：${missing.map(field => REQUIRED_NAMES[field][0]).join('、')}`,
        `${missing.length} left: ${missing.map(field => REQUIRED_NAMES[field][1]).join(', ')}`)
  const outline = configText(config.coreOutline)
  const outlineOwned = ownershipOf('coreOutline').ownedByArchitecture
  const aiReason = modelMissing ? text('先在设置里添加 AI 模型', 'Add an AI model in Settings first') : null
  const fillReason = aiReason ?? (outline.trim() ? null : text('先写核心大纲，AI 按它补全其余设定', 'Write the core outline first; AI fills in the rest from it'))
  const marks = SHEET_FIELDS.map(field => sheetMark(config, aiSources, field.id))
  const markCount = (mark: SheetMark) => marks.filter(item => item === mark).length
  const sheetCount = [
    text(`${SHEET_FIELDS.length} 项`, `${SHEET_FIELDS.length} ${pluralEn(SHEET_FIELDS.length, 'item')}`),
    markCount('empty') && text(`${markCount('empty')} 项未填`, `${markCount('empty')} empty`),
    markCount('ai-filled') && text(`${markCount('ai-filled')} 项 AI 填写`, `${markCount('ai-filled')} AI-written`),
    markCount('ai-expanded') && text(`${markCount('ai-expanded')} 项 AI 扩写`, `${markCount('ai-expanded')} AI-expanded`),
  ].filter(Boolean).join(' · ')
  const threshold = resolveNarrativeThreadDormantThreshold(config.narrativeThreadDormantChapterThreshold)

  const startFill = () => {
    const session = captureProjectSession(useProjectStore.getState().currentProject)
    if (!session) return
    if (startConfigGeneration({ idea: outline, projectSession: session, onGenerated: form.applyGeneratedTo(session) })) setExpandFields(null)
  }
  const requestFill = () => {
    const fields = configFieldsToExpand(config, text)
    const skipped = configFieldsSkippedByExpansion(config, text)
    /*
     * 只要有「会被改动的」或「会被跳过的」，都应该先让作者知道。
     *
     * 原来的条件是 `fields.length > 0`。现在骨架和核心大纲不再进补全，
     * 如果作者只写了这两栏，清单为空 → 直接开跑，什么都不说。
     * 作者会看到「补全完成」，但那两栏纹丝不动，以为是 bug。
     */
    if (fields.length > 0 || skipped.length > 0) {
      setExpandFields(fields)
      setExpandSkipped(skipped)
    } else {
      setExpandSkipped([])
      startFill()
    }
  }
  const requestGenerate = (field: GeneratableField, label: string) => {
    // 书名落在 ProjectData.name，不在 NovelConfig 里，没有「替换这一栏」可言。
    if (field === 'bookTitle') {
      void form.generateField(field)
      return
    }
    const current = configText(config[field]).trim()
    // 只有「会替换 + 这一栏确实有内容」才需要问。空栏替换没有损失。
    if (current && generationReplacesField(field)) {
      setReplaceConfirm({ field, label, chars: current.length })
      return
    }
    /*
     * 追加语义也不能静默。
     *
     * 现在追加的只有几格（配角档案、写作要求、参考作品）。作者第二次点生成
     * 想「换一批」，实际会叠加到原文后面；不提示的话他会以为生成失败。
     */
    if (current) {
      setAppendConfirm({ field, label, chars: current.length })
      return
    }
    void form.generateField(field)
  }

  const goNext = async () => {
    if (form.dirty) {
      const before = authorPlace()
      try {
        if (!await form.save(true)) return
      } catch {
        return
      }
      // 保存期间作者可能回了书房、开了设置页或换到别的标签；这时不再把作者拉去架构。
      if (authorPlace() !== before) return
    }
    navigate({ kind: 'stage', stage: 'architecture' })
  }

  const genre = configText(config.genre)
  const audience = configText(config.targetAudience)
  return (
    <div className="stage-setup">
      <div className="stage-setup-scroll">
        <div className="stage-setup-inner">
          <header className="stage-setup-head">
            <div className="stage-setup-kicker">
              <span className="stage-setup-numeral" aria-hidden="true">i</span>
              <span className="stage-eyebrow">{text('第一步 · 设定', 'Step one · Setup')}</span>
            </div>
            <h1 className="stage-setup-title">{text('先定下这本书的设定。', 'Set up this book.')}</h1>
            <p className="stage-setup-lede">{text(
              '类型、篇幅、目标读者和核心大纲必填。其余可以空着，写好核心大纲后交给 AI 补全，之后随时能改。',
              'Genre, length, target readers and the core outline are required. Leave the rest blank and let AI fill it in from the outline; you can change anything later.',
            )}</p>
          </header>

          {modelMissing && <ModelMissingNotice />}

          <section className="stage-setup-basics" aria-label={text('基本设定', 'Basics')}>
            {/*
              书名单列一行：它的落点是 project_core.project_name（不是 NovelConfig 字段），
              生成后只换库里的名字，不改项目目录。
            */}
            <div className="stage-setup-field stage-setup-name">
              <label className="stage-setup-label" htmlFor={`${baseId}-name`}>{text('书名', 'Book title')}</label>
              <div className="stage-setup-name-row">
                <input
                  id={`${baseId}-name`}
                  className="pi-input"
                  value={currentProject?.name ?? ''}
                  placeholder={text('如：雨夜列车', 'e.g. The Night Train')}
                  onChange={event => form.updateProjectName(event.target.value)}
                />
                <AiButton field="bookTitle" label={text('书名', 'Book title')} form={form} disabledReason={aiReason} onRequest={() => requestGenerate('bookTitle', text('书名', 'Book title'))} />
              </div>
              <GenerateError field="bookTitle" label={text('书名', 'Book title')} form={form} />
            </div>
            <div className="stage-setup-field">
              <RequiredLabel htmlFor={`${baseId}-genre`} name={text('类型', 'Genre')} missing={isMissing('genre')} alert={alert('genre')} />
              <select id={`${baseId}-genre`} className="stage-select" data-placeholder={!genre || undefined} value={genre}
                onChange={event => form.update('genre', event.target.value)} onBlur={() => leave('genre')}>
                <option value="" disabled>{text('请选择', 'Choose')}</option>
                {genre && !NOVEL_GENRES.includes(genre) && <option value={genre}>{genre}</option>}
                {NOVEL_GENRES.map(value => <option key={value} value={value}>{text(value, GENRE_EN[value] ?? value)}</option>)}
              </select>
            </div>
            <div className="stage-setup-field" role="group" aria-labelledby={lengthId}
              onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) leave('length') }}>
              <RequiredLabel id={lengthId} name={text('篇幅', 'Length')} missing={isMissing('length')} alert={alert('length')} />
              <div className="stage-setup-length">
                <NumberInput value={config.totalChapters as number | ''} fallback={100} min={1} label={text('总章数', 'Total chapters')}
                  onChange={value => form.update('totalChapters', value as number)} />
                <span>{text('章 · 每章约', 'ch. ·')}</span>
                <NumberInput value={config.wordsPerChapter as number | ''} fallback={3000} min={100} label={text('每章字数', 'Words per chapter')}
                  onChange={value => form.update('wordsPerChapter', value as number)} />
                <span>{text('字', 'words')}</span>
              </div>
            </div>
            <div className="stage-setup-field">
              <RequiredLabel htmlFor={`${baseId}-audience`} name={text('目标读者', 'Target readers')} missing={isMissing('targetAudience')} alert={alert('targetAudience')} />
              <select id={`${baseId}-audience`} className="stage-select" data-placeholder={!audience || undefined} value={audience}
                onChange={event => form.update('targetAudience', event.target.value)} onBlur={() => leave('targetAudience')}>
                <option value="" disabled>{text('请选择', 'Choose')}</option>
                {audience && !Object.hasOwn(AUDIENCE_EN, audience) && <option value={audience}>{audience}</option>}
                {Object.entries(AUDIENCE_EN).map(([value, labelEn]) => <option key={value} value={value}>{text(value, labelEn)}</option>)}
              </select>
            </div>
            <div className="stage-setup-field">
              <label className="stage-setup-label" htmlFor={`${baseId}-pov`}>{text('叙事视角', 'Point of view')}</label>
              <OptionSelect id={`${baseId}-pov`} value={config.narrativePOV} options={POV_OPTIONS} onChange={value => form.update('narrativePOV', value)} />
            </div>
            <div className="stage-setup-field">
              <label className="stage-setup-label" htmlFor={`${baseId}-structure`}>{text('故事结构', 'Story structure')}</label>
              <OptionSelect id={`${baseId}-structure`} value={config.plotStructure} options={STRUCTURE_OPTIONS} onChange={value => form.update('plotStructure', value)} />
            </div>
            <div className="stage-setup-field">
              <label className="stage-setup-label" htmlFor={`${baseId}-sub`}>{text('细分类型', 'Subgenre')}</label>
              <input id={`${baseId}-sub`} className="pi-input" value={configText(config.subGenre)}
                placeholder={text('如：修仙/重生/末世', 'e.g. cultivation / rebirth')} onChange={event => form.update('subGenre', event.target.value)} />
            </div>
            <div className="stage-setup-field">
              <label className="stage-setup-label" htmlFor={`${baseId}-language`}>{text('写作语言', 'Writing language')}</label>
              <select id={`${baseId}-language`} className="stage-select" value={resolveWritingLanguage(config.writingLanguage)}
                onChange={event => form.update('writingLanguage', event.target.value as WritingLanguage)}>
                <option value="zh-CN">{text('简体中文', 'Simplified Chinese')}</option>
                <option value="en-US">English</option>
              </select>
            </div>
            <div className="stage-setup-field">
              <label className="stage-setup-label" htmlFor={`${baseId}-thread`}>{text('伏笔沉寂提醒', 'Dormant thread reminder')}</label>
              <div className="stage-setup-length">
                <NumberInput id={`${baseId}-thread`} value={config.narrativeThreadDormantChapterThreshold as unknown === '' ? '' : threshold}
                  fallback={DEFAULT_NARRATIVE_THREAD_DORMANT_THRESHOLD} min={MIN_NARRATIVE_THREAD_DORMANT_THRESHOLD} max={MAX_NARRATIVE_THREAD_DORMANT_THRESHOLD}
                  label={text('伏笔沉寂提醒（章）', 'Dormant thread reminder (chapters)')}
                  onChange={value => form.update('narrativeThreadDormantChapterThreshold', (value === '' ? '' : resolveNarrativeThreadDormantThreshold(value)) as number)} />
                <span>{text('章没推进就提醒', 'chapters idle')}</span>
              </div>
              <p className="stage-setup-field-note">{text(
                `在剧情页标出。默认 ${DEFAULT_NARRATIVE_THREAD_DORMANT_THRESHOLD} 章，只影响这部作品。`,
                `Flagged on the plot page. Default ${DEFAULT_NARRATIVE_THREAD_DORMANT_THRESHOLD}; this book only.`,
              )}</p>
            </div>
          </section>

          <section className="stage-setup-sheet" aria-labelledby={`${baseId}-sheet`}>
            <div className="stage-setup-sheet-head">
              <h2 id={`${baseId}-sheet`} className="stage-setup-sheet-title">{text('设定细则', 'Details')}</h2>
              <span className="stage-setup-sheet-count" role="status">{sheetCount}</span>
            </div>
            {SHEET_FIELDS.map(field => <SheetRow key={field.id} field={field} config={config} aiSources={aiSources} form={form} aiReason={aiReason} onRequest={requestGenerate} ownership={ownershipOf(field.id)} />)}
          </section>

          {/*
            * 核心大纲同样有「架构页有一份」的问题：架构总结出故事前提后，
            * 正文以 premise 为准，这一栏会被静默让位。
            * 有架构内容时改成只读镜像，并把「去哪改」写清楚。
            */}
          <section className="stage-setup-outline" data-missing={isMissing('coreOutline') || undefined}>
            <div className="stage-setup-outline-head">
              <RequiredLabel htmlFor={baseId} name={text('核心大纲', 'Core outline')} missing={isMissing('coreOutline')} alert={alert('coreOutline')} />
              {/*
                * 「我还没想法」放在「AI 生成」**前面**，而且只在核心大纲还空着时出现。
                *
                * 这个顺序是刻意的，对应真实处境：
                *   有想法  → 写下来，再用「AI 生成」按它补全其余设定
                *   没想法  → 先要几个方向，挑一个，再写下来
                *
                * 链路顺序上，脑洞 Skill 绑在架构页「故事前提」（`generate-core-seed`），
                * 而进入架构页要求核心大纲/人设/世界观至少一项非空
                * （`guardArchitectureGeneration`）。于是「完全没想法」的作者
                * 走不进链路，脑洞能力在他最需要的时候恰好不可用。
                *
                * 把它放回设定页第一格，起点才是对的。
                */}
              {!outline.trim() && (
                <Button
                  variant="text"
                  size="sm"
                  disabled={Boolean(aiReason) || form.generatingField !== null}
                  title={aiReason ?? undefined}
                  onClick={() => { void form.generateField('coreOutline', 'brainstorm') }}
                  data-brainstorm
                >
                  <Lightbulb size={14} aria-hidden />
                  {form.generatingField === 'coreOutline'
                    ? text('正在想…', 'Thinking…')
                    : text('我还没想法', 'No idea yet')}
                </Button>
              )}
              <AiButton field="coreOutline" label={text('核心大纲', 'Core outline')} form={form} disabledReason={aiReason} onRequest={() => requestGenerate('coreOutline', text('核心大纲', 'Core outline'))} />
            </div>
            {form.brainstormResult?.field === 'coreOutline' && (
              <BrainstormPanel
                text={form.brainstormResult.text}
                onUse={(draft) => {
                  form.update('coreOutline', draft)
                  form.clearBrainstorm()
                }}
                onDismiss={form.clearBrainstorm}
              />
            )}
            <textarea
              id={baseId}
              className="stage-setup-outline-input"
              value={outline}
              placeholder={text('谁，在哪里，想要什么，又被什么挡住了路。', 'Who, where, what they want, and what stands in the way.')}
              onChange={event => form.update('coreOutline', event.target.value)}
              onBlur={() => leave('coreOutline')}
            />
            <div className="stage-setup-outline-foot">
              <span>{outlineOwned && !outline.trim()
                /*
                 * 架构已有故事前提、而这一栏是空的：不能再劝「写下核心大纲就能继续」。
                 * 那会让作者以为被这一个空框卡住了——其实架构页那份已经在用了。
                 */
                ? text('架构页已有故事前提，正文用的是那份；这一栏是空的。想换成自己的说法，写在这里再重新生成架构。', 'A premise already exists on the Architecture page and drafting uses it; this field is empty. Write your own version here and regenerate architecture to replace it.')
                : text('用一两句话说说这个故事，AI 按它补全其余设定。', 'Tell the story in a sentence or two; AI fills in the rest from it.')}</span>
              <span className="pi-num-ui">{text(`${countDraftUnits(outline)} 字`, `${countDraftUnits(outline)} ${pluralEn(countDraftUnits(outline), 'word')}`)}</span>
            </div>
            {outlineOwned && (
              <p className="stage-setup-field-note" data-arch-expanded>
                {outline.trim()
                  ? text(
                    `架构页的故事前提已据此展开（${ownershipOf('coreOutline').archChars} 字），正文用的是那份。这里改的是核心大纲，改完建议重新生成架构。`,
                    `The story premise on the Architecture page was expanded from this (${ownershipOf('coreOutline').archChars} characters), and drafting uses that. Edits here change the core outline — regenerate architecture afterwards.`,
                  )
                  : text(
                    `架构页已有一份故事前提（${ownershipOf('coreOutline').archChars} 字），但它不是从这一栏展开的——这一栏现在是空的。`,
                    `The Architecture page already holds a premise (${ownershipOf('coreOutline').archChars} characters), but it was not expanded from this field — this field is empty now.`,
                  )}
              </p>
            )}
            <GenerateError field="coreOutline" label={text('核心大纲', 'Core outline')} form={form} />
            {/*
              * 核心大纲也能绑 Skill——它是唯一一个「有 AI 生成按钮、
              * 却没有任何配置入口」的字段（其余 6 格都有选择器）。
              */}
            <FieldSkillPicker purpose={OUTLINE_FIELD_PURPOSE} />
          </section>

          {/*
            作品简介放在最后：它是给读者看的成品文案，不影响写作链路，
            也不进「设定细则」的 AI 来源标记（那一组是写作时要读进去的字段）。

            ## 文案必须诚实（原来两句都在承诺不会发生的事）

            1. 占位符原来写「留空的话 AI 会按上面的设定和大纲写一段」——
               底部「AI 补全其余设定」的字段清单里没有 bookSynopsis，
               生成合同也只要求 9 个字段。只有点它自己那个「AI 生成」才会写。
            2. 脚注原来写「只在发布和书架里用」——生产代码里没有任何地方读它：
               书架卡片显示类型/更新时间，概览摘要取正文摘录，导出用的是
               core.synopsis 而不是简介；应用里也还没有「发布」功能。

            现在只说「保存」这个事实，不再承诺去向。
          */}
          <section className="stage-setup-outline stage-setup-blurb" aria-labelledby={`${baseId}-blurb`}>
            <div className="stage-setup-outline-head">
              <h2 id={`${baseId}-blurb`} className="stage-setup-label">{text('作品简介', 'Book blurb')}</h2>
              <AiButton field="bookSynopsis" label={text('作品简介', 'Book blurb')} form={form} disabledReason={aiReason} onRequest={() => requestGenerate('bookSynopsis', text('作品简介', 'Book blurb'))} />
            </div>
            <textarea
              id={`${baseId}-blurb-input`}
              className="stage-setup-outline-input"
              aria-labelledby={`${baseId}-blurb`}
              value={configText(config.bookSynopsis)}
              placeholder={text(
                '给读者看的简介，不是情节大纲。留空不会自动生成；点右上角「AI 生成」才会写一段。',
                'The blurb readers see, not a plot outline. Leaving it blank will not generate anything; only the “Generate” button above writes one.',
              )}
              onChange={event => form.update('bookSynopsis', event.target.value)}
            />
            <div className="stage-setup-outline-foot">
              <span>{text(
                '不参与写作，只保存下来供你自己查看。生成会替换整段，不与原文合并。',
                'Never used in drafting; stored for your own reference. Generating replaces the whole blurb rather than appending.',
              )}</span>
              <span className="pi-num-ui">{text(`${countDraftUnits(configText(config.bookSynopsis))} 字`, `${countDraftUnits(configText(config.bookSynopsis))} ${pluralEn(countDraftUnits(configText(config.bookSynopsis)), 'word')}`)}</span>
            </div>
            <GenerateError field="bookSynopsis" label={text('作品简介', 'Book blurb')} form={form} />
          </section>
        </div>
      </div>

      <footer className="stage-setup-foot">
        <Button variant="secondary" disabled={fillReason !== null || filling} aria-describedby={fillReason ? fillReasonId : undefined} onClick={requestFill}>
          {filling ? <LoaderCircle size={15} className="stage-update-spin" aria-hidden="true" /> : <Sparkles size={15} className="stage-setup-spark" aria-hidden="true" />}
          {filling ? text('AI 正在补全…', 'AI is filling in…') : text('AI 补全其余设定', 'Fill the rest with AI')}
        </Button>
        <DisabledReason id={fillReasonId} reason={fillReason} />
        {form.saveOutcome === 'failed'
          ? <span className="stage-setup-hint" id={hintId} data-tone="danger" role="alert">{text('没能保存。设定还在这一页，没有丢，可以再保存一次。', 'Could not save. Your setup is still on this page; try saving again.')}</span>
          : <span className="stage-setup-hint" id={hintId} data-ready={missing.length === 0 || undefined} role="status">{hint}</span>}
        {form.dirty && (
          <Button variant="text" disabled={form.saving} onClick={() => void form.save()}>
            {form.saving ? text('正在保存…', 'Saving…') : text('保存', 'Save')}<kbd>{commandLabel('s')}</kbd>
          </Button>
        )}
        <Button variant="primary" disabled={missing.length > 0 || form.saving} aria-describedby={hintId} onClick={() => void goNext()}>
          {text('下一步：故事架构', 'Next: story architecture')}
          <ArrowRight size={15} aria-hidden="true" />
        </Button>
      </footer>

      <InkDialog
        open={expandFields !== null}
        onOpenChange={next => { if (!next) { setExpandFields(null); setExpandSkipped([]) } }}
        title={text('补全其余设定？', 'Fill in the rest?')}
        description={expandFields && expandFields.length > 0
          ? text('下面这些已经有你写的内容。AI 会保留原文，只在后面补充：', 'These already have your writing. AI keeps it and only adds to it:')
          : text('你写好的那几栏不会被改动，AI 只补空着的部分：', 'What you have written stays as is; AI only fills the blanks:')}
        footer={(
          <>
            <Button variant="secondary" onClick={() => { setExpandFields(null); setExpandSkipped([]) }}>{text('取消', 'Cancel')}</Button>
            <Button variant="primary" onClick={startFill}>{text('继续补全', 'Continue')}</Button>
          </>
        )}
      >
        {expandFields && expandFields.length > 0 && (
          <ul className="stage-setup-expand-list">
            {expandFields.map(field => <li key={field}>{field}</li>)}
          </ul>
        )}
        {/*
          * 「骨架」和「核心大纲」不会被补全。
          *
          * 它们是作者的输入（架构页拿它们当展开起点），被追加会变成
          * 「骨架 + 完整版」混合文本。所以这里要说明——否则作者点了补全、
          * 发现那两栏没变，会以为是 bug。
          */}
        {expandSkipped.length > 0 && (
          <p className="mt-2 text-[0.72rem] leading-5 text-[var(--color-text-muted)]" data-expand-skipped>
            {text(
              `这几栏不会被补全：${expandSkipped.join('、')}。它们是架构展开的起点，保留你写的样子。想重写请用那一栏的「AI 生成」。`,
              `${expandSkipped.join(', ')} will not be filled — they are the starting points architecture expands from, and are kept as you wrote them. Use that field's “Generate” button to rewrite one.`,
            )}
          </p>
        )}
      </InkDialog>

      {/*
        * 替换确认。
        *
        * 底部一键（追加，破坏性小）弹「扩写已有的设定？」，
        * 而字段旁这一下是整段替换，原来什么都不问，只在运行日志里写一句。
        * 越安全的操作越啰嗦、越危险的操作越沉默——这里把它反过来。
        */}
      <InkDialog
        open={replaceConfirm !== null}
        onOpenChange={next => { if (!next) setReplaceConfirm(null) }}
        title={text(`替换「${replaceConfirm?.label ?? ''}」？`, `Replace “${replaceConfirm?.label ?? ''}”?`)}
        description={text(
          `这一栏已经有 ${replaceConfirm?.chars ?? 0} 字。生成结果会整段替换它，原文不会保留。`,
          `This field already has ${replaceConfirm?.chars ?? 0} characters. The generated text replaces it entirely; your own text is not kept.`,
        )}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setReplaceConfirm(null)}>{text('取消', 'Cancel')}</Button>
            <Button
              variant="primary"
              onClick={() => {
                const target = replaceConfirm
                setReplaceConfirm(null)
                if (target) void form.generateField(target.field)
              }}
            >
              {text('替换并生成', 'Replace and generate')}
            </Button>
          </>
        )}
      >
        <p>{text(
          '想保留原文的话，先把它复制出去，或者改用页面底部的「AI 补全其余设定」（那个只补充、不替换）。',
          'To keep your text, copy it out first, or use “Fill the rest with AI” at the bottom of the page — that one only adds, never replaces.',
        )}</p>
      </InkDialog>

      {/*
        * 追加确认。
        *
        * 这一栏有内容、而这一次生成是**追加**（配角档案、写作要求、参考作品）。
        * 追加原来完全不提示：作者第二次点「AI 生成」想换一批，实际得到
        * 「旧档案 + 新档案」，界面什么都没说，他会以为生成失败或只写了一半。
        *
        * 不提供「替换」选项：那要改命令签名和写回逻辑，风险大于收益。
        * 想彻底重写的人可以先把这一栏清空——文案里直接说这一点。
        */}
      <InkDialog
        open={appendConfirm !== null}
        onOpenChange={next => { if (!next) setAppendConfirm(null) }}
        title={text(`追加到「${appendConfirm?.label ?? ''}」？`, `Append to “${appendConfirm?.label ?? ''}”?`)}
        description={text(
          `这一栏已经有 ${appendConfirm?.chars ?? 0} 字。AI 生成的内容会接在它后面，原文保留。`,
          `This field already has ${appendConfirm?.chars ?? 0} characters. The generated text will be added after it; your existing text stays.`,
        )}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setAppendConfirm(null)}>{text('取消', 'Cancel')}</Button>
            <Button
              variant="primary"
              onClick={() => {
                const target = appendConfirm
                setAppendConfirm(null)
                if (target) void form.generateField(target.field)
              }}
            >
              {text('继续追加', 'Append')}
            </Button>
          </>
        )}
      >
        <p>{text(
          '想要「换掉原有内容」而不是叠加：先清空这一栏，再点 AI 生成。',
          'To replace rather than stack: clear this field first, then generate.',
        )}</p>
      </InkDialog>
    </div>
  )
}
