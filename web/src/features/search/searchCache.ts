import type { SearchResult } from '@/types.ts'

export const CACHE_TTL_MS = 5 * 60_000

/** The cache and request key: trimmed and lower-cased, so "Lofi " and "lofi" share a result. */
export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase()
}

export interface SearchCache {
  get: (query: string) => SearchResult[] | undefined
  set: (query: string, results: SearchResult[]) => void
}

/** In-memory, per guild page. Entries expire after 5 minutes. */
export function createSearchCache(now: () => number = Date.now, ttlMs = CACHE_TTL_MS): SearchCache {
  const entries = new Map<string, { at: number; results: SearchResult[] }>()
  return {
    get(query) {
      const key = normalizeQuery(query)
      const hit = entries.get(key)
      if (!hit) return undefined
      if (now() - hit.at >= ttlMs) {
        entries.delete(key)
        return undefined
      }
      return hit.results
    },
    set(query, results) {
      entries.set(normalizeQuery(query), { at: now(), results })
    },
  }
}
