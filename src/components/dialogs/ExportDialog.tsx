import { useState } from 'react'
import { CheckCircle2, Download, FileText, Files, Sparkles, Type, XCircle } from 'lucide-react'
import { useProjectStore } from '../../stores/project-store'
import { routeModelId } from '../../services/model-routing'
import { freezeWritingSkillsSnapshot } from '../../services/agent/writing-skill-bindings'
import { GenerateFieldCommand } from '../../services/workflows/commands/generate-field.command'
import {
  exportNovel,
  type ExportFormat,
  type ExportProjectSnapshot,
} from '../../services/export-service'
import { ipc } from '../../services/ipc-client'
import {
  Dialog, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription,
} from '../ui/Dialog'
import { Button } from '../ui/Button'
import { toast } from '../ui/Toast'
import { displayedErrorMessage } from '../../i18n/app-errors'
import { cn } from '../../lib/utils'
import { currentInterfaceLocale, useLocaleStore } from '../../stores/locale-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { randomUUID } from '../../utils/id'
import {
  captureProjectSession,
  isProjectSessionCurrent,
} from '../project-session-gate'
import type { ExternalDirectoryGrant, ProjectSessionContext } from '../../shared/ipc-channels'
import { resolveWritingLanguage } from '../../shared/writing-language'

interface Props {
  isOpen: boolean
  onClose: () => void
}

interface ExportTaskState {
  session: ProjectSessionContext
  exporting: boolean
  result: { success: boolean; path?: string; error?: string } | null
}

/** 导出对话框 — 使用 shadcn/ui */
export default function ExportDialog({ isOpen, onClose }: Props) {
  const currentProject = useProjectStore(s => s.currentProject)
  const [format, setFormat] = useState<ExportFormat>('merged-md')
  const [includeOutline, setIncludeOutline] = useState(true)
  const [includeBlurb, setIncludeBlurb] = useState(false)
  const [blurbOpen, setBlurbOpen] = useState(false)
  const [blurbSaving, setBlurbSaving] = useState(false)
  const [generatingBlurb, setGeneratingBlurb] = useState(false)
  const [taskState, setTaskState] = useState<ExportTaskState | null>(null)
  const text = useLocaleStore(s => s.text)
  const activeTask = taskState && isProjectSessionCurrent(taskState.session) ? taskState : null
  const exporting = activeTask?.exporting ?? false
  const result = activeTask?.result ?? null
  const blurb = currentProject?.novelConfig.bookSynopsis ?? ''
  const sessionIdKey = currentProject ? `${currentProject.id}:${currentProject.sessionLease}` : ''
  const [prevSessionKey, setPrevSessionKey] = useState(sessionIdKey)
  if (sessionIdKey !== prevSessionKey) {
    setPrevSessionKey(sessionIdKey)
    setBlurbSaving(false)
    setGeneratingBlurb(false)
  }

  const saveBlurb = async () => {
    const projectSession = captureProjectSession(currentProject)
    if (!currentProject || !projectSession) return
    setBlurbSaving(true)
    try {
      const res = await ipc.invokeWithProjectSession(projectSession, 'project:update-config', currentProject.id, { novelConfig: currentProject.novelConfig }, currentProject.path)
      if (!isProjectSessionCurrent(projectSession)) return
      if (res.success) {
        useProjectStore.getState().publishSavedNovelConfig({ bookSynopsis: blurb }, projectSession, 'none')
      } else {
        toast.error(displayedErrorMessage(currentInterfaceLocale(), res.error, text('保存简介失败', 'Could not save blurb')))
      }
    } catch (error) {
      if (isProjectSessionCurrent(projectSession)) {
        toast.error(displayedErrorMessage(currentInterfaceLocale(), error, text('保存简介失败', 'Could not save blurb')))
      }
    } finally {
      if (isProjectSessionCurrent(projectSession)) setBlurbSaving(false)
    }
  }

  const generateBlurb = async () => {
    const projectSession = captureProjectSession(currentProject)
    if (!currentProject || !projectSession) return
    if (!routeModelId('generate-field:book-synopsis')) {
      toast.error(text('请先在设置中配置默认 AI 模型后再生成简介。', 'Configure a default AI model in Settings before generating a blurb.'))
      return
    }
    setGeneratingBlurb(true)
    try {
      const writingLanguage = resolveWritingLanguage(currentProject.novelConfig.writingLanguage)
      const writingSkillSnapshot = await freezeWritingSkillsSnapshot(projectSession, writingLanguage, ['generate-field-book-synopsis'])
      if (!isProjectSessionCurrent(projectSession)) return
      const command = new GenerateFieldCommand('bookSynopsis')
      await command.execute({
        step: { id: '', commandId: '', name: '', params: {} },
        context: {
          runId: `export-blurb:${randomUUID()}`,
          projectPath: projectSession.projectPath,
          projectSession,
          writingLanguage,
          uiLocale: useLocaleStore.getState().locale,
          interfaceLocale: currentInterfaceLocale(),
          writingSkills: writingSkillSnapshot,
          data: {},
          cancelled: false,
        },
        callbacks: {
          log: (msg: string) => useWorkflowStore.getState().addLog('info', msg),
          setProgress: () => {},
          appendText: () => {},
        },
      })
    } catch (error) {
      if (isProjectSessionCurrent(projectSession)) {
        toast.error(displayedErrorMessage(currentInterfaceLocale(), error, text('生成简介失败', 'Could not generate blurb')))
      }
    } finally {
      if (isProjectSessionCurrent(projectSession)) setGeneratingBlurb(false)
    }
  }

  const handleExport = async () => {
    const projectSession = captureProjectSession(currentProject)
    if (!currentProject || !projectSession) return
    const projectSnapshot: ExportProjectSnapshot = Object.freeze({
      id: projectSession.projectId,
      sessionLease: projectSession.leaseId,
      path: projectSession.projectPath,
      name: currentProject.name,
      novelConfig: Object.freeze({
        genre: currentProject.novelConfig.genre,
        targetAudience: currentProject.novelConfig.targetAudience,
        writingLanguage: resolveWritingLanguage(currentProject.novelConfig.writingLanguage),
      }),
    })
    let destination: ExternalDirectoryGrant | null
    try {
      destination = await ipc.invoke('dialog:select-export-directory')
    } catch {
      if (!isProjectSessionCurrent(projectSession)) return
      setTaskState({
        session: projectSession,
        exporting: false,
        result: { success: false, error: text('选择导出目录失败，请重试。', 'Could not choose an export folder. Try again.') },
      })
      return
    }
    if (!destination || !isProjectSessionCurrent(projectSession)) return

    setTaskState({ session: projectSession, exporting: true, result: null })
    let res: Awaited<ReturnType<typeof exportNovel>>
    try {
      res = await exportNovel({ format, grantId: destination.grantId, includeOutline, includeBlurb }, projectSnapshot, projectSession)
    } catch {
      if (!isProjectSessionCurrent(projectSession)) return
      setTaskState({
        session: projectSession,
        exporting: false,
        result: { success: false, error: text('导出失败，请重试。', 'Export failed. Try again.') },
      })
      return
    }
    if (!isProjectSessionCurrent(projectSession)) return
    setTaskState({
      session: projectSession,
      exporting: false,
      result: res.success && res.path
        ? { ...res, path: `${destination.displayName}/${res.path}` }
        : res,
    })
  }

  const FORMAT_OPTIONS: Array<{ value: ExportFormat; label: string; desc: string; icon: React.ReactNode }> = [
    { value: 'merged-md', label: text('合并 Markdown', 'Merged Markdown'), desc: text('全书合并为单个 .md 文件', 'Combine the novel into one .md file'), icon: <FileText size={18} /> },
    { value: 'split-md', label: text('分章 Markdown', 'Chapter Markdown'), desc: text('每章一个独立 .md 文件', 'Create one .md file per chapter'), icon: <Files size={18} /> },
    { value: 'txt', label: text('纯文本 TXT', 'Plain text'), desc: text('去除格式标记的纯文本', 'Export plain text without formatting'), icon: <Type size={18} /> },
  ]

  return (
    <Dialog open={isOpen} onOpenChange={(v) => { if (!v && !exporting) onClose() }}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Download size={16} className="text-[var(--color-accent)]" />
            {text('导出项目', 'Export project')}
          </DialogTitle>
          <DialogDescription>{text('选择导出格式和目标目录', 'Choose a format and destination folder.')}</DialogDescription>
        </DialogHeader>

        <div className="px-5 py-4 space-y-3">
          {/* 格式选择 */}
          <div className="space-y-2" role="group" aria-label={text('导出格式', 'Export format')}>
            {FORMAT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={format === opt.value}
                onClick={() => setFormat(opt.value)}
                className={cn(
                  'w-full flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-colors border text-left',
                  format === opt.value
                    ? 'bg-[var(--color-active)] border-[var(--color-accent)]'
                    : 'bg-[var(--color-panel)] border-[var(--color-border)] hover:bg-[var(--color-hover)]'
                )}
              >
                <div className={cn(
                  'transition-colors',
                  format === opt.value ? 'text-[var(--color-accent)]' : 'text-[var(--color-text-secondary)]'
                )}>
                  {opt.icon}
                </div>
                <div>
                  <div className="text-xs font-medium text-[var(--color-text)]">{opt.label}</div>
                  <div className="text-xs text-[var(--color-text-muted)]">{opt.desc}</div>
                </div>
              </button>
            ))}
          </div>

          {/* 选项 */}
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs cursor-pointer text-[var(--color-text-secondary)]">
              <input type="checkbox" checked={includeOutline} onChange={(e) => setIncludeOutline(e.target.checked)} />
              {text('包含故事大纲', 'Include story outline')}
            </label>
            <label className="flex items-center gap-2 text-xs cursor-pointer text-[var(--color-text-secondary)]">
              <input type="checkbox" checked={includeBlurb} onChange={(e) => setIncludeBlurb(e.target.checked)} />
              {text('包含作品简介', 'Include book blurb')}
            </label>
          </div>

          {/* 作品简介（给读者看，不参与 AI 写作） */}
          <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                className="text-xs font-medium text-[var(--color-text)] hover:underline"
                onClick={() => setBlurbOpen(open => !open)}
              >
                {text(blurbOpen ? '收起作品简介' : '编辑作品简介（给读者看，不参与写作）', blurbOpen ? 'Hide book blurb' : 'Edit book blurb (reader copy, not used in drafting)')}
              </button>
              <Button
                variant="text"
                size="sm"
                disabled={generatingBlurb || (isOpen && !routeModelId('generate-field:book-synopsis'))}
                onClick={generateBlurb}
              >
                <Sparkles size={12} />
                {generatingBlurb ? text('生成中…', 'Generating…') : text('AI 生成', 'AI generate')}
              </Button>
            </div>
            {blurbOpen && (
              <div className="space-y-2">
                <textarea
                  className="w-full min-h-[84px] rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-2 text-xs text-[var(--color-text)]"
                  value={blurb}
                  placeholder={text('给读者看的简介，不是情节大纲。留空不会自动生成；点右上角「AI 生成」才会写一段。', 'The blurb readers see, not a plot outline. Leaving it blank will not generate anything; only “AI generate” writes one.')}
                  onChange={e => currentProject && useProjectStore.getState().updateNovelConfig({ bookSynopsis: e.target.value }, captureProjectSession(currentProject) ?? undefined)}
                />
                <div className="flex items-center justify-between text-[0.7rem] text-[var(--color-text-muted)]">
                  <span>{text('不参与写作，仅保存在本地或随导出输出。', 'Never used in drafting; stored for reference or included when exporting.')}</span>
                  <Button variant="secondary" size="sm" disabled={blurbSaving} onClick={() => void saveBlurb()}>
                    {blurbSaving ? text('保存中…', 'Saving…') : text('保存简介', 'Save blurb')}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* 结果 */}
          {result && (
            <div
              role={result.success ? 'status' : 'alert'}
              className={cn(
                'p-3 rounded-lg text-xs',
                result.success ? 'bg-[var(--ok-soft)] text-[var(--color-success-text)]' : 'bg-[var(--danger-soft)] text-[var(--color-error-text)]'
              )}
            >
              {result.success ? <CheckCircle2 size={14} className="inline mr-1" /> : <XCircle size={14} className="inline mr-1" />}
              {result.success ? text(`已导出到：${result.path}`, `Exported to: ${result.path}`) : result.error}
            </div>
          )}
        </div>

        <DialogFooter className="justify-end">
          <Button variant="default" onClick={handleExport} disabled={exporting}>
            <Download size={13} />
            {exporting ? text('导出中...', 'Exporting...') : text('选择目录并导出', 'Choose folder and export')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
