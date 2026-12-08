import { useId } from 'react'
import { Lightbulb, LoaderCircle, Sparkles } from 'lucide-react'

import { displayedErrorMessage } from '../../../i18n/app-errors'
import type { GeneratableField } from '../../../services/workflows/commands/generate-field.command'
import { pluralEn } from '../../../shared/plural-en'
import { currentInterfaceLocale, useLocaleStore } from '../../../stores/locale-store'
import { Button } from '../../ui/Button'
import { InkDialog } from '../InkDialog'
import type { FieldGenerationConfirmTarget, NovelConfigFormHandle } from './use-field-generation-confirm'

export type { NovelConfigFormHandle }

export function DisabledReason({ id, reason }: { id: string; reason: string | null }) {
  return reason ? <span id={id} className="stage-visually-hidden">{reason}</span> : null
}

/** 单个配置字段旁边的「AI 生成」动作按钮。 */
export function AiButton({ field, label, form, disabledReason, onRequest }: {
  field: GeneratableField
  label: string
  form: NovelConfigFormHandle
  disabledReason: string | null
  onRequest: () => void
}) {
  const text = useLocaleStore(s => s.text)
  const reasonId = useId()
  const busy = form.generatingField === field
  const reason = disabledReason ?? (
    form.generatingField !== null && !busy
      ? text('正在生成另一项，完成后再试', 'Another field is generating. Try again when it finishes')
      : null
  )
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
export function GenerateError({ field, label, form }: {
  field: GeneratableField
  label: string
  form: NovelConfigFormHandle
}) {
  const text = useLocaleStore(s => s.text)
  const error = form.generateError
  if (error?.field !== field) return null
  const reason = displayedErrorMessage(currentInterfaceLocale(), error.message)
  return (
    <p className="stage-setup-error" role="alert">
      {text(`「${label}」没有生成：${reason}。原来的内容没有改动。`, `“${label}” was not generated: ${reason}. Nothing was changed.`)}
    </p>
  )
}

/**
 * 「我还没想法」的候选方向面板：先给方向，由作者挑定后再写入锚点，不直接替作者做主。
 */
export function BrainstormPanel({ text: content, onUse, onDismiss }: {
  text: string
  onUse: (draft: string) => void
  onDismiss: () => void
}) {
  const text = useLocaleStore(s => s.text)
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
          '这些还不是定稿。选定一个会写入上方核心灵感锚点；随后点击本卡「AI 生成」，才会据此展开为完整故事前提。',
          'These are directions, not final prose. Picking one writes it into the core outline anchor; click “Generate” on this card to expand it into the full premise.',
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

export function FieldGenerationConfirmDialogs({
  form,
  replaceConfirm,
  appendConfirm,
  onCloseReplace,
  onCloseAppend,
  replaceTip,
}: {
  form: NovelConfigFormHandle
  replaceConfirm: FieldGenerationConfirmTarget | null
  appendConfirm: FieldGenerationConfirmTarget | null
  onCloseReplace: () => void
  onCloseAppend: () => void
  replaceTip?: { zh: string; en: string }
}) {
  const text = useLocaleStore(s => s.text)
  return (
    <>
      <InkDialog
        open={replaceConfirm !== null}
        onOpenChange={next => { if (!next) onCloseReplace() }}
        title={text(`替换「${replaceConfirm?.label ?? ''}」？`, `Replace “${replaceConfirm?.label ?? ''}”?`)}
        description={text(
          `这一栏已经有 ${replaceConfirm?.chars ?? 0} 字。生成结果会整段替换它，原文不会保留。`,
          `This field already has ${replaceConfirm?.chars ?? 0} ${pluralEn(replaceConfirm?.chars ?? 0, 'character')}. The generated text replaces it entirely; your own text is not kept.`,
        )}
        footer={(
          <>
            <Button variant="secondary" onClick={onCloseReplace}>{text('取消', 'Cancel')}</Button>
            <Button
              variant="primary"
              onClick={() => {
                const target = replaceConfirm
                onCloseReplace()
                if (target) void form.generateField(target.field)
              }}
            >
              {text('替换并生成', 'Replace and generate')}
            </Button>
          </>
        )}
      >
        <p>{text(
          replaceTip?.zh ?? '想保留原文的话，先把它复制出去再点生成。',
          replaceTip?.en ?? 'To keep your existing text, copy it out before generating.',
        )}</p>
      </InkDialog>

      <InkDialog
        open={appendConfirm !== null}
        onOpenChange={next => { if (!next) onCloseAppend() }}
        title={text(`追加到「${appendConfirm?.label ?? ''}」？`, `Append to “${appendConfirm?.label ?? ''}”?`)}
        description={text(
          `这一栏已经有 ${appendConfirm?.chars ?? 0} 字。AI 生成的内容会接在它后面，原文保留。`,
          `This field already has ${appendConfirm?.chars ?? 0} ${pluralEn(appendConfirm?.chars ?? 0, 'character')}. The generated text will be added after it; your existing text stays.`,
        )}
        footer={(
          <>
            <Button variant="secondary" onClick={onCloseAppend}>{text('取消', 'Cancel')}</Button>
            <Button
              variant="primary"
              onClick={() => {
                const target = appendConfirm
                onCloseAppend()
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
    </>
  )
}
