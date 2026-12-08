import { useEffect } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { useLocaleStore } from '../../../stores/locale-store'
import { Button } from '../../ui/Button'
import { useAnchoredLayer } from '../../ui/use-anchored-layer'
import { FieldSkillPicker } from '../setup/FieldSkillPicker'

/**
 * 正文阶段就地查看并切换写作配方（方法档 + 语体风格），无需跳出正文去全局设置页改绑。
 */
export default function ChapterSkillRecipePopover({ variant }: { variant: 'draft' | 'written' }) {
  const text = useLocaleStore(s => s.text)
  const layer = useAnchoredLayer('start')
  const { open, layerId, anchorRef, triggerRef, layerRef, renderLayer, toggle } = layer

  useEffect(() => {
    if (open) layerRef.current?.focus()
  }, [open, layerRef])

  const title = text('当前写作配方', 'Writing skills for this book')

  return (
    <div className="pi-anchor" ref={anchorRef} data-chapter-skill-recipe>
      <Button
        ref={triggerRef}
        variant="text"
        size="sm"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? layerId : undefined}
        onClick={toggle}
      >
        <SlidersHorizontal size={14} aria-hidden />
        {text('写作配方', 'Writing skills')}
      </Button>
      {open && renderLayer(
        <div
          id={layerId}
          ref={layerRef}
          role="dialog"
          aria-label={title}
          tabIndex={-1}
          className="pi-popover stage-ch-options stage-ch-skill-popover"
        >
          <p className="pi-popover-title">{title}</p>
          <div className="space-y-2.5">
            <div className="space-y-0.5">
              <div className="text-[0.72rem] font-medium text-[var(--color-text-secondary)]">
                {text('起草正文', 'Draft chapter')}
              </div>
              <FieldSkillPicker purpose="chapter-draft" kind="guidance" prefixLabel={text('方法', 'Method')} />
              <FieldSkillPicker purpose="chapter-draft" kind="style" prefixLabel={text('语体', 'Style')} />
            </div>
            {variant === 'written' && (
              <>
                <div className="space-y-0.5 border-t border-[var(--color-border)] pt-2">
                  <div className="text-[0.72rem] font-medium text-[var(--color-text-secondary)]">
                    {text('AI 审稿', 'Review chapter')}
                  </div>
                  <FieldSkillPicker purpose="review-chapter" kind="guidance" prefixLabel={text('方法', 'Method')} />
                </div>
                <div className="space-y-0.5 border-t border-[var(--color-border)] pt-2">
                  <div className="text-[0.72rem] font-medium text-[var(--color-text-secondary)]">
                    {text('按审稿意见修稿 / 直接修稿', 'Revise draft')}
                  </div>
                  <FieldSkillPicker purpose="refine-from-review" kind="guidance" prefixLabel={text('按审稿', 'From review')} />
                  <FieldSkillPicker purpose="refine-draft" kind="guidance" prefixLabel={text('直接修稿', 'Direct')} />
                  <FieldSkillPicker purpose="refine-draft" kind="style" prefixLabel={text('修稿语体', 'Style')} />
                </div>
              </>
            )}
          </div>
          <p className="stage-ch-options-foot">
            {text('修改会同步保存到本书配置，下次起草/审稿/修稿即生效。', 'Saved to this book immediately; applies on the next draft, review, or revision.')}
          </p>
        </div>,
      )}
    </div>
  )
}
