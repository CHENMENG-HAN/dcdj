import { isFxStyle, type FxStyle } from './types.ts'

const KEY = 'dcdj:fx'

/** The viewer's full-screen background choice (DESIGN.md "Full-screen background effects"). Intensity 0..100, speed 0..300 (100 = 1x). */
export interface FxPrefs {
  style: FxStyle
  intensity: number
  speed: number
}

export const DEFAULT_FX: FxPrefs = { style: 'classic', intensity: 80, speed: 100 }

const clampInt = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback

/** Whatever was stored, made valid: unknown styles and out-of-range numbers fall back to the defaults. */
export function normalizeFx(raw: Partial<Record<keyof FxPrefs, unknown>> | null | undefined): FxPrefs {
  return {
    style: isFxStyle(raw?.style) ? raw.style : DEFAULT_FX.style,
    intensity: clampInt(raw?.intensity, 0, 100, DEFAULT_FX.intensity),
    speed: clampInt(raw?.speed, 0, 300, DEFAULT_FX.speed),
  }
}

// localStorage can be missing or throw (private windows, blocked site data): every access is guarded.
let memory: FxPrefs | null = null
let snapshot: { raw: string | null; value: FxPrefs } = { raw: null, value: DEFAULT_FX }

/** The current choice. The same object is returned until it changes (so it can feed `useSyncExternalStore`). */
export function readFx(): FxPrefs {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(KEY)
  } catch {
    return memory ?? DEFAULT_FX
  }
  if (raw === null) return memory ?? DEFAULT_FX
  if (raw === snapshot.raw) return snapshot.value
  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    // unreadable: defaults
  }
  snapshot = { raw, value: normalizeFx(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null) }
  return snapshot.value
}

const listeners = new Set<() => void>()
export const subscribeFx = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function rememberFx(next: FxPrefs): void {
  const value = normalizeFx(next)
  try {
    window.localStorage.setItem(KEY, JSON.stringify(value))
    memory = null
  } catch {
    memory = value // kept for this tab only
  }
  for (const l of [...listeners]) l()
}
