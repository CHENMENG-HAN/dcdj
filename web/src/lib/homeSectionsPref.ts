export const HOME_SECTIONS = ['radio', 'favorites', 'shared', 'mine', 'charts', 'recent'] as const
export type HomeSectionId = (typeof HOME_SECTIONS)[number]

const KEY = 'dcdj:home-sections'

export interface HomeSectionsPrefs {
  order: readonly HomeSectionId[]
  hidden: readonly HomeSectionId[]
}

export const DEFAULT_HOME_SECTIONS: HomeSectionsPrefs = {
  order: HOME_SECTIONS,
  hidden: [],
}

export function isHomeSectionId(v: unknown): v is HomeSectionId {
  return typeof v === 'string' && (HOME_SECTIONS as readonly string[]).includes(v)
}

function uniqueSectionIds(raw: unknown): HomeSectionId[] {
  if (!Array.isArray(raw)) return []
  const out: HomeSectionId[] = []
  for (const item of raw) {
    if (isHomeSectionId(item) && !out.includes(item)) out.push(item)
  }
  return out
}

/** Normalizes arbitrary input into a complete permutation for `order` and a deduplicated subset for `hidden`. */
export function normalizeHomeSections(raw: { order?: unknown; hidden?: unknown } | null | undefined): HomeSectionsPrefs {
  const validOrder = uniqueSectionIds(raw?.order)
  const order: HomeSectionId[] = [...validOrder, ...HOME_SECTIONS.filter((s) => !validOrder.includes(s))]
  const hidden: HomeSectionId[] = uniqueSectionIds(raw?.hidden)
  return { order, hidden }
}

export function sameHomeSections(a: HomeSectionsPrefs, b: HomeSectionsPrefs): boolean {
  return (
    a.order.length === b.order.length &&
    a.hidden.length === b.hidden.length &&
    a.order.every((id, i) => id === b.order[i]) &&
    a.hidden.every((id, i) => id === b.hidden[i])
  )
}

export function isDefaultHomeSections(p: HomeSectionsPrefs): boolean {
  return sameHomeSections(p, DEFAULT_HOME_SECTIONS)
}

/** Move `id` up (-1) or down (+1) relative to the currently visible sections. Returns null when already at the edge. */
export function moveSectionInOrder(
  order: readonly HomeSectionId[],
  visible: readonly HomeSectionId[],
  id: HomeSectionId,
  delta: -1 | 1,
): HomeSectionId[] | null {
  const vIdx = visible.indexOf(id)
  if (vIdx < 0) return null
  const targetId = visible[vIdx + delta]
  if (!targetId) return null
  return dropSectionInOrder(order, id, targetId, delta === -1 ? 'before' : 'after')
}

/** Move `draggedId` right before or after `targetId` in `order`. Returns null when the order does not change. */
export function dropSectionInOrder(
  order: readonly HomeSectionId[],
  draggedId: HomeSectionId,
  targetId: HomeSectionId,
  position: 'before' | 'after',
): HomeSectionId[] | null {
  if (draggedId === targetId) return null
  const without = order.filter((s) => s !== draggedId)
  const tIdx = without.indexOf(targetId)
  if (tIdx < 0) return null
  const insertAt = position === 'before' ? tIdx : tIdx + 1
  const next = [...without.slice(0, insertAt), draggedId, ...without.slice(insertAt)]
  if (next.every((s, i) => s === order[i])) return null
  return next
}

let memory: HomeSectionsPrefs | null = null
let snapshot: { raw: string | null; value: HomeSectionsPrefs } = { raw: null, value: DEFAULT_HOME_SECTIONS }
const listeners = new Set<() => void>()

export function readHomeSections(): HomeSectionsPrefs {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(KEY)
  } catch {
    return memory ?? DEFAULT_HOME_SECTIONS
  }
  if (raw === null) return memory ?? DEFAULT_HOME_SECTIONS
  if (raw === snapshot.raw) return snapshot.value
  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    // invalid JSON: fall back to defaults
  }
  snapshot = {
    raw,
    value: normalizeHomeSections(parsed && typeof parsed === 'object' ? (parsed as { order?: unknown; hidden?: unknown }) : null),
  }
  return snapshot.value
}

export function subscribeHomeSections(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function rememberHomeSections(next: { order?: readonly HomeSectionId[]; hidden?: readonly HomeSectionId[] }): HomeSectionsPrefs {
  const current = readHomeSections()
  const value = normalizeHomeSections({
    order: next.order ?? current.order,
    hidden: next.hidden ?? current.hidden,
  })
  try {
    const serialized = JSON.stringify(value)
    window.localStorage.setItem(KEY, serialized)
    snapshot = { raw: serialized, value }
    memory = null
  } catch {
    memory = value
  }
  for (const l of [...listeners]) l()
  return value
}

export function resetHomeSectionsStore(): void {
  memory = null
  snapshot = { raw: null, value: DEFAULT_HOME_SECTIONS }
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
  for (const l of [...listeners]) l()
}
