const KEY = 'dcdj:recent-searches'
export const MAX_RECENT = 8

/** Newest first, de-duplicated ignoring case. Any storage failure (private mode, quota, blocked) reads as "nothing". */
export function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((q): q is string => typeof q === 'string' && q.trim() !== '').slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

function write(list: string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    // Not remembering is fine; the search itself already worked.
  }
}

/** Records a query (moving it to the front if it was there) and returns the new list. */
export function addRecent(query: string): string[] {
  const q = query.trim()
  if (!q) return readRecent()
  const next = [q, ...readRecent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, MAX_RECENT)
  write(next)
  return next
}

export function removeRecent(query: string): string[] {
  const next = readRecent().filter((x) => x !== query)
  write(next)
  return next
}
