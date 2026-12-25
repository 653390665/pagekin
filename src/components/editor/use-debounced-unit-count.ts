import { useEffect, useState } from 'react'
import { countDraftUnits } from '../../shared/draft-units'

/** 超过该字符数后，编辑期间的字数统计改走防抖，避免每次按键全量正则扫描卡顿。 */
export const LARGE_DOC_UNIT_COUNT_THRESHOLD = 10_000
export const LARGE_DOC_UNIT_COUNT_DEBOUNCE_MS = 200

export function useDebouncedDraftUnitCount(content: string): number {
  const [count, setCount] = useState(() => countDraftUnits(content))

  useEffect(() => {
    if (content.length < LARGE_DOC_UNIT_COUNT_THRESHOLD) {
      setCount(countDraftUnits(content))
      return
    }
    const timer = setTimeout(() => {
      setCount(countDraftUnits(content))
    }, LARGE_DOC_UNIT_COUNT_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [content])

  return count
}
