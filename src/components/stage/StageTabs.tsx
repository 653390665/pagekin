import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import type { EditorTab } from '../../stores/editor-store'
import { useLocaleStore } from '../../stores/locale-store'
import { stageTabName } from './stage-text'

interface StageTabsProps {
  tabs: readonly EditorTab[]
  activeTabId: string | null
  onSelect: (tabId: string) => void
  onClose: (tabId: string) => void
  onReorder?: (fromIndex: number, toIndex: number) => void
  tabDomId: (tabId: string) => string
  panelId: string
}

/** 内容区标签条。只有一个标签时由外壳收起；←→ 在标签间移动，Ctrl+Shift+PageUp/PageDown 或拖拽可调整顺序，Delete 关闭当前聚焦的标签。 */
export default function StageTabs({ tabs, activeTabId, onSelect, onClose, onReorder, tabDomId, panelId }: StageTabsProps) {
  const text = useLocaleStore(s => s.text)
  const list = useRef<HTMLDivElement>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dropIndicator, setDropIndicator] = useState<{ tabId: string; position: 'before' | 'after' } | null>(null)

  // 标签条隐藏了滚动条，激活标签在可视区外时作者看不到它，也没有可拖的滚动条
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeTabId])

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (onReorder && event.ctrlKey && event.shiftKey && (event.key === 'PageUp' || event.key === 'PageDown')) {
      const nextIndex = event.key === 'PageUp' ? index - 1 : index + 1
      if (nextIndex >= 0 && nextIndex < tabs.length) {
        event.preventDefault()
        const movedId = tabs[index].id
        onReorder(index, nextIndex)
        requestAnimationFrame(() => {
          list.current?.querySelector<HTMLElement>(`#${CSS.escape(tabDomId(movedId))}`)?.focus()
        })
      }
      return
    }
    const target = event.key === 'ArrowRight' ? tabs[(index + 1) % tabs.length]
      : event.key === 'ArrowLeft' ? tabs[(index - 1 + tabs.length) % tabs.length]
        : event.key === 'Home' ? tabs[0]
          : event.key === 'End' ? tabs.at(-1)
            : undefined
    if (target) {
      event.preventDefault()
      onSelect(target.id)
      list.current?.querySelector<HTMLElement>(`#${CSS.escape(tabDomId(target.id))}`)?.focus()
    } else if (event.key === 'Delete') {
      event.preventDefault()
      onClose(tabs[index].id)
    }
  }

  const handleDragStart = (event: DragEvent<HTMLDivElement>, tabId: string) => {
    if (!onReorder) return
    setDraggingId(tabId)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', tabId)
  }

  const handleDragOver = (event: DragEvent<HTMLDivElement>, tabId: string) => {
    if (!onReorder || !draggingId || draggingId === tabId) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const rect = event.currentTarget.getBoundingClientRect()
    const position: 'before' | 'after' = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
    setDropIndicator(current => current?.tabId === tabId && current.position === position ? current : { tabId, position })
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>, targetTabId: string) => {
    if (!onReorder) return
    event.preventDefault()
    const sourceId = draggingId ?? event.dataTransfer.getData('text/plain')
    const fromIndex = tabs.findIndex(tab => tab.id === sourceId)
    const targetIndex = tabs.findIndex(tab => tab.id === targetTabId)
    const position = dropIndicator?.tabId === targetTabId ? dropIndicator.position : 'before'
    setDraggingId(null)
    setDropIndicator(null)
    if (fromIndex === -1 || targetIndex === -1 || fromIndex === targetIndex) return
    let toIndex = position === 'after' ? targetIndex + 1 : targetIndex
    if (fromIndex < toIndex) toIndex -= 1
    if (toIndex !== fromIndex) onReorder(fromIndex, toIndex)
  }

  const handleDragEnd = () => {
    setDraggingId(null)
    setDropIndicator(null)
  }

  return (
    <div className="stage-tabs" role="tablist" aria-label={text('已打开的页面', 'Open pages')} ref={list}>
      {tabs.map((tab, index) => {
        const active = tab.id === activeTabId
        const name = stageTabName(tab, text)
        const dropPosition = dropIndicator?.tabId === tab.id ? dropIndicator.position : undefined
        return (
          <div
            key={tab.id}
            className="stage-tab"
            role="presentation"
            draggable={Boolean(onReorder)}
            data-active={active || undefined}
            data-dirty={tab.dirty || undefined}
            data-dragging={draggingId === tab.id || undefined}
            data-drop-position={dropPosition}
            onDragStart={event => handleDragStart(event, tab.id)}
            onDragOver={event => handleDragOver(event, tab.id)}
            onDrop={event => handleDrop(event, tab.id)}
            onDragEnd={handleDragEnd}
          >
            <button
              type="button"
              role="tab"
              id={tabDomId(tab.id)}
              className="stage-tab-label"
              aria-selected={active}
              aria-controls={active ? panelId : undefined}
              tabIndex={active ? 0 : -1}
              onClick={() => onSelect(tab.id)}
              onKeyDown={event => onKeyDown(event, index)}
            >
              {name}
            </button>
            <button
              type="button"
              className="stage-tab-close"
              tabIndex={-1}
              aria-label={tab.dirty
                ? text(`关闭「${name}」，有未保存的修改`, `Close “${name}” (unsaved changes)`)
                : text(`关闭「${name}」`, `Close “${name}”`)}
              onClick={() => onClose(tab.id)}
            >
              <span className="stage-tab-dirty" aria-hidden="true" />
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
