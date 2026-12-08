import { useEffect, useState } from 'react'
import { ipc } from '../services/ipc-client'

export const DEFAULT_AUTO_SAVE_INTERVAL_SECONDS = 30
export const AUTO_SAVE_INTERVAL_OPTIONS = [0, 10, 30, 60, 120] as const

let cachedSeconds = DEFAULT_AUTO_SAVE_INTERVAL_SECONDS
const listeners = new Set<(seconds: number) => void>()

export function normalizeAutoSaveIntervalSeconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return DEFAULT_AUTO_SAVE_INTERVAL_SECONDS
  }
  return value === 0 ? 0 : Math.max(3, Math.round(value))
}

function notifyListeners(seconds: number): void {
  for (const listener of listeners) listener(seconds)
}

export async function refreshAutoSaveIntervalSeconds(): Promise<number> {
  try {
    const config = await ipc.invoke('config:get')
    if (config && typeof config === 'object' && 'autoSaveInterval' in config && config.autoSaveInterval !== undefined) {
      cachedSeconds = normalizeAutoSaveIntervalSeconds(config.autoSaveInterval)
    } else {
      cachedSeconds = DEFAULT_AUTO_SAVE_INTERVAL_SECONDS
    }
  } catch {
    cachedSeconds = DEFAULT_AUTO_SAVE_INTERVAL_SECONDS
  }
  notifyListeners(cachedSeconds)
  return cachedSeconds
}

export async function saveAutoSaveIntervalSeconds(seconds: number): Promise<number> {
  const next = normalizeAutoSaveIntervalSeconds(seconds)
  const result = await ipc.invoke('config:set', { autoSaveInterval: next })
  if (!result.success) throw new Error(result.error || 'Could not save auto-save interval.')
  cachedSeconds = next
  notifyListeners(next)
  return next
}

export function useAutoSaveIntervalSeconds(): number {
  const [seconds, setSeconds] = useState(cachedSeconds)
  useEffect(() => {
    listeners.add(setSeconds)
    void refreshAutoSaveIntervalSeconds()
    return () => {
      listeners.delete(setSeconds)
    }
  }, [])
  return seconds
}
