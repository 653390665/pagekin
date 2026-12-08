import { useId, useState } from 'react'
import { ArrowRight, LoaderCircle, Sparkles } from 'lucide-react'
import type { NovelConfig } from '../../../shared/ipc-channels'
import {
  DEFAULT_NARRATIVE_THREAD_DORMANT_THRESHOLD,
  MAX_NARRATIVE_THREAD_DORMANT_THRESHOLD,
  MIN_NARRATIVE_THREAD_DORMANT_THRESHOLD,
  resolveNarrativeThreadDormantThreshold,
} from '../../../shared/narrative-thread'
import { resolveWritingLanguage, type WritingLanguage } from '../../../shared/writing-language'
import { aiSourceOf, configText, type AiSources } from '../../../shared/novel-config-ai-sources'
import { SETUP_RULE_FIELD_IDS, SHEET_FIELD_PURPOSE } from './setup-fields'
import { ActiveSkillsStatusBar } from './ActiveSkillsStatusBar'
import { FieldSkillPicker } from './FieldSkillPicker'
import { sameProjectPathKey } from '../../../shared/project-session-context'
import type { GeneratableField } from '../../../services/workflows/commands/generate-field.command'
import { useEditorStore } from '../../../stores/editor-store'
import { useLayoutStore } from '../../../stores/layout-store'
import { useLocaleStore } from '../../../stores/locale-store'
import { navigate } from '../../../stores/navigation/navigation-intents'
import { useStageStore } from '../../../stores/navigation/stage-store'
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
import { ONE_MISSING_HINT, POV_OPTIONS, REQUIRED_NAMES, SHEET_FIELDS, STRUCTURE_OPTIONS, type SheetField } from './setup-fields'
import { AiButton, DisabledReason, FieldGenerationConfirmDialogs, GenerateError } from './SetupFieldControls'
import { useFieldGenerationConfirm } from './use-field-generation-confirm'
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

function SheetRow({ field, config, aiSources, form, aiReason, onRequest }: {
  field: SheetField
  config: NovelConfig
  aiSources: AiSources | undefined
  form: Form
  aiReason: string | null
  onRequest: (field: GeneratableField, label: string) => void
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
  const [left, setLeft] = useState<ReadonlySet<SetupField>>(() => new Set())
  const baseId = useId()
  const hintId = useId()
  const lengthId = useId()
  const fillReasonId = useId()

  const { config } = form
  const { requestGenerate, dialogProps } = useFieldGenerationConfirm(form, config)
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
  const aiReason = modelMissing ? text('先在设置里添加 AI 模型', 'Add an AI model in Settings first') : null
  const hasFillBasis = Boolean(outline.trim() || configText(config.genre).trim())
  const fillReason = aiReason ?? (hasFillBasis ? null : text('先选好类型或在架构页写下核心灵感，AI 才能补全其余设定', 'Choose a genre or add a core outline in Architecture first so AI can fill in the rest'))
  const activeSheetFields = SHEET_FIELDS.filter(field => SETUP_RULE_FIELD_IDS.has(field.id))
  const marks = activeSheetFields.map(field => sheetMark(config, aiSources, field.id))
  const markCount = (mark: SheetMark) => marks.filter(item => item === mark).length
  const sheetCount = [
    text(`${activeSheetFields.length} 项`, `${activeSheetFields.length} ${pluralEn(activeSheetFields.length, 'item')}`),
    markCount('empty') && text(`${markCount('empty')} 项未填`, `${markCount('empty')} empty`),
    markCount('ai-filled') && text(`${markCount('ai-filled')} 项 AI 填写`, `${markCount('ai-filled')} AI-written`),
    markCount('ai-expanded') && text(`${markCount('ai-expanded')} 项 AI 扩写`, `${markCount('ai-expanded')} AI-expanded`),
  ].filter(Boolean).join(' · ')
  const threshold = resolveNarrativeThreadDormantThreshold(config.narrativeThreadDormantChapterThreshold)

  const startFill = () => {
    const session = captureProjectSession(useProjectStore.getState().currentProject)
    if (!session) return
    const idea = outline.trim()
      || [configText(config.genre).trim(), configText(config.subGenre).trim(), configText(config.targetAudience).trim()]
        .filter(Boolean)
        .join(' · ')
    if (startConfigGeneration({ idea, projectSession: session, onGenerated: form.applyGeneratedTo(session) })) setExpandFields(null)
  }
  const requestFill = () => {
    const fields = configFieldsToExpand(config, text)
    const skipped = configFieldsSkippedByExpansion(config, text)
    if (fields.length > 0 || skipped.length > 0) {
      setExpandFields(fields)
      setExpandSkipped(skipped)
    } else {
      setExpandSkipped([])
      startFill()
    }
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
            <h1 className="stage-setup-title">{text('先定下这本书的立项与写作规约。', 'Set the charter and writing rules.')}</h1>
            <p className="stage-setup-lede">{text(
              '类型、篇幅和目标读者必填，下方可补充长期写作规约。故事前提与世界观铁律已归入「架构」页，随时可改；也可以直接让写作助手通过对话帮你定调。',
              'Genre, length, and target readers are required; add long-term writing rules below. Story premise and worldbuilding anchors live on the Architecture page—or shape everything with the writing assistant.',
            )}</p>
            <div className="stage-setup-head-actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => useStageStore.setState({
                  sheet: {
                    kind: 'agent',
                    promptSeed: text(
                      '我想写一部新书，先跟我对话聊出核心卖点、书名、题材、篇幅和一句话核心立意，确认后直接帮我写入本作设定。',
                      'I am starting a new novel. Ask me focused questions to settle the book title, genre, target length, POV, and a single converged core premise, then propose saving the setup once I confirm.',
                    ),
                  },
                })}
              >
                <Sparkles size={14} aria-hidden="true" />
                {text('用 AI 助手对话构思', 'Brainstorm with AI assistant')}
              </Button>
            </div>
            <ActiveSkillsStatusBar />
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
              <h2 id={`${baseId}-sheet`} className="stage-setup-sheet-title">{text('写作规约', 'Writing rules')}</h2>
              <span className="stage-setup-sheet-count" role="status">{sheetCount}</span>
            </div>
            {activeSheetFields.map(field => <SheetRow key={field.id} field={field} config={config} aiSources={aiSources} form={form} aiReason={aiReason} onRequest={requestGenerate} />)}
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
        <Button variant="primary" disabled={form.saving} aria-describedby={hintId} onClick={() => void goNext()}>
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

      <FieldGenerationConfirmDialogs
        {...dialogProps}
        replaceTip={{
          zh: '想保留原文的话，先把它复制出去，或者改用页面底部的「AI 补全其余设定」（那个只补充、不替换）。',
          en: 'To keep your text, copy it out first, or use “Fill the rest with AI” at the bottom of the page — that one only adds, never replaces.',
        }}
      />
    </div>
  )
}
