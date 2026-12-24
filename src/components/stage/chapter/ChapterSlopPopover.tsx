import { useEffect, useMemo, useState } from 'react'
import { Copy, RefreshCw, ScanSearch, Sparkles } from 'lucide-react'
import { analyzeNovelSlop, buildDeslopGuidancePrompt } from '../../../shared/novel-slop-check'
import { useLocaleStore } from '../../../stores/locale-store'
import { Button } from '../../ui/Button'
import { toast } from '../../ui/Toast'
import { useAnchoredLayer } from '../../ui/use-anchored-layer'

interface ChapterSlopPopoverProps {
  content: string
  /** 手动点「重新体检」时抓取最新编辑器原文（即使尚未触发防抖保存）。 */
  getLatestContent?: () => string
  /** 支持一键将体检生成的去味指令带入「直接修稿」弹窗。 */
  onRefineWithGuidance?: (prompt: string) => void
  refineDisabled?: boolean
}

/**
 * 本地离线、零 Token 的确定性小说 AI 味体检面板（按章节字数校准）：
 * 实时统计真正出戏的套话、微表情与密度超标项，支持手动重新体检、一键去味修稿与复制指令。
 */
export default function ChapterSlopPopover({
  content,
  getLatestContent,
  onRefineWithGuidance,
  refineDisabled,
}: ChapterSlopPopoverProps) {
  const text = useLocaleStore(s => s.text)
  const locale = useLocaleStore(s => s.locale)
  const [snapshot, setSnapshot] = useState<{ base: string; body: string } | null>(null)
  const [checkedAt, setCheckedAt] = useState<string | null>(null)

  const activeContent = snapshot && snapshot.base === content ? snapshot.body : content
  const report = useMemo(() => analyzeNovelSlop(activeContent), [activeContent])
  const layer = useAnchoredLayer('start')
  const { open, layerId, anchorRef, triggerRef, layerRef, renderLayer, toggle, close } = layer

  useEffect(() => {
    if (open) layerRef.current?.focus()
  }, [open, layerRef])

  if (report.charCount === 0) return null

  const title = text('本地 AI 味体检', 'Local AI-slop check')
  const levelText = report.level === 'clean'
    ? text('自然', 'Clean')
    : report.level === 'mild'
      ? text(`轻度 · ${report.score}`, `Mild · ${report.score}`)
      : text(`偏高 · ${report.score}`, `High · ${report.score}`)

  const recheck = () => {
    const latest = getLatestContent ? getLatestContent() : content
    setSnapshot({ base: content, body: latest })
    const now = new Date()
    const hh = String(now.getHours()).padStart(2, '0')
    const mm = String(now.getMinutes()).padStart(2, '0')
    const ss = String(now.getSeconds()).padStart(2, '0')
    setCheckedAt(`${hh}:${mm}:${ss}`)
    const next = analyzeNovelSlop(latest)
    toast.info(text(
      `已重新体检最新正文（${next.charCount} 字）：指数 ${next.score} / 100`,
      `Rechecked latest text (${next.charCount} chars): score ${next.score} / 100`,
    ))
  }

  const copyGuidance = () => {
    const prompt = buildDeslopGuidancePrompt(report, locale === 'en-US' ? 'en-US' : 'zh-CN')
    void navigator.clipboard.writeText(prompt)
      .then(() => toast.success(text('已复制去味修稿指令，可粘贴到「直接修稿」', 'Copied anti-slop revision prompt')))
      .catch(() => toast.error(text('无法复制去味指令', 'Could not copy anti-slop prompt')))
  }

  const refineWithGuidance = () => {
    if (!onRefineWithGuidance) return
    const prompt = buildDeslopGuidancePrompt(report, locale === 'en-US' ? 'en-US' : 'zh-CN')
    close(false)
    onRefineWithGuidance(prompt)
  }

  return (
    <div className="pi-anchor" ref={anchorRef} data-chapter-slop-check>
      <Button
        ref={triggerRef}
        variant="secondary"
        size="sm"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? layerId : undefined}
        onClick={toggle}
      >
        <ScanSearch size={14} aria-hidden />
        {text('AI 味体检', 'AI-slop')}
        <span className="stage-ch-slop-badge" data-level={report.level}>
          {levelText}
        </span>
      </Button>
      {open && renderLayer(
        <div
          id={layerId}
          ref={layerRef}
          role="dialog"
          aria-label={title}
          tabIndex={-1}
          className="pi-popover stage-ch-options stage-ch-slop-popover"
        >
          <div className="stage-ch-slop-head">
            <p className="pi-popover-title">{title}</p>
            <span className="stage-ch-slop-score" data-level={report.level}>
              {text(`指数 ${report.score} / 100`, `Score ${report.score} / 100`)}
            </span>
          </div>
          <p className="stage-ch-slop-sub">
            {checkedAt
              ? text(
                  `已于 ${checkedAt} 重检当前 ${report.charCount} 字（按篇幅校准，保趣味轻约束）。`,
                  `Rechecked ${report.charCount} chars at ${checkedAt} (length-calibrated).`,
                )
              : text(
                  `实时本地扫描 ${report.charCount} 字（零 Token，按篇幅校准；改字或合并后自动更新，也可随时手动重检）。`,
                  `Live offline scan of ${report.charCount} chars (0 tokens, length-calibrated; auto-updates on edit or merge).`,
                )}
          </p>
          <ul className="stage-ch-slop-metrics">
            {report.metrics.map(metric => (
              <li key={metric.key} data-exceeded={metric.exceeded ? 'true' : undefined}>
                <span>{locale === 'en-US' ? metric.labelEn : metric.labelZh}</span>
                <strong>{locale === 'en-US' ? metric.detailEn : metric.detailZh}</strong>
              </li>
            ))}
          </ul>
          {report.hits.length > 0 && (
            <div className="stage-ch-slop-hits">
              <p className="stage-ch-slop-hits-title">
                {text(`命中位置示例（共 ${report.hits.length} 处）`, `Sample hits (${report.hits.length} total)`)}
              </p>
              <ul>
                {report.hits.slice(0, 10).map((hit, index) => (
                  <li key={`${hit.category}-${hit.offset}-${index}`}>
                    <em>{locale === 'en-US' ? hit.labelEn : hit.labelZh}</em>
                    <span>{hit.excerpt}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="stage-ch-slop-foot">
            <Button variant="text" size="sm" onClick={recheck}>
              <RefreshCw size={13} aria-hidden />
              {text('重新体检', 'Recheck')}
            </Button>
            <div className="stage-ch-slop-foot-actions">
              <Button variant="secondary" size="sm" onClick={copyGuidance}>
                <Copy size={13} aria-hidden />
                {text('复制指令', 'Copy prompt')}
              </Button>
              {onRefineWithGuidance && report.issueCount > 0 && (
                <Button variant="primary" size="sm" disabled={refineDisabled} onClick={refineWithGuidance}>
                  <Sparkles size={13} aria-hidden />
                  {text('一键去味修稿', 'Revise anti-slop')}
                </Button>
              )}
            </div>
          </div>
        </div>,
      )}
    </div>
  )
}
