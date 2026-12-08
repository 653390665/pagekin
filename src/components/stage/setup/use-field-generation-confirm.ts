import { useState } from 'react'

import type { GeneratableField } from '../../../services/workflows/commands/generate-field.command'
import { generationReplacesField } from '../../../services/workflows/novel-config-expansion'
import type { NovelConfig } from '../../../shared/ipc-channels'
import { configText } from '../../../shared/novel-config-ai-sources'
import { useNovelConfigForm } from '../../editor/use-novel-config-form'

export type NovelConfigFormHandle = ReturnType<typeof useNovelConfigForm>

export interface FieldGenerationConfirmTarget {
  field: GeneratableField
  label: string
  chars: number
}

/**
 * 封装单项 AI 生成的「整段替换 / 末尾追加」前置确认状态，
 * 搭配 `FieldGenerationConfirmDialogs` 供设定页与架构页锚点共用。
 */
export function useFieldGenerationConfirm(
  form: NovelConfigFormHandle,
  config: NovelConfig | null | undefined,
) {
  const [replaceConfirm, setReplaceConfirm] = useState<FieldGenerationConfirmTarget | null>(null)
  const [appendConfirm, setAppendConfirm] = useState<FieldGenerationConfirmTarget | null>(null)

  const requestGenerate = (field: GeneratableField, label: string) => {
    if (field === 'bookTitle') {
      void form.generateField(field)
      return
    }
    const current = config ? configText(config[field as keyof NovelConfig]).trim() : ''
    if (current && generationReplacesField(field)) {
      setReplaceConfirm({ field, label, chars: current.length })
      return
    }
    if (current) {
      setAppendConfirm({ field, label, chars: current.length })
      return
    }
    void form.generateField(field)
  }

  return {
    requestGenerate,
    dialogProps: {
      form,
      replaceConfirm,
      appendConfirm,
      onCloseReplace: () => setReplaceConfirm(null),
      onCloseAppend: () => setAppendConfirm(null),
    },
  }
}
