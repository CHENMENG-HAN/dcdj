import { describe, expect, it } from 'vitest'
import { CACHE_TTL_MS, createSearchCache, normalizeQuery } from './searchCache.ts'

const result = { id: '1', title: 'T', url: 'https://x/1', durationMs: 1000, channel: 'C' }

describe('search cache', () => {
  it('normalises by trimming and lower-casing', () => {
    expect(normalizeQuery('  LoFi Beats ')).toBe('lofi beats')
  })

  it('shares one entry between spellings of the same query', () => {
    const cache = createSearchCache(() => 0)
    cache.set('Lofi ', [result])
    expect(cache.get(' lofi')).toEqual([result])
    expect(cache.get('jazz')).toBeUndefined()
  })

  it('expires entries after 5 minutes', () => {
    let t = 1_000
    const cache = createSearchCache(() => t)
    cache.set('lofi', [result])
    t += CACHE_TTL_MS - 1
    expect(cache.get('lofi')).toBeDefined()
    t += 1
    expect(cache.get('lofi')).toBeUndefined()
  })

  it('caches an empty result list too', () => {
    const cache = createSearchCache(() => 0)
    cache.set('nothing', [])
    expect(cache.get('nothing')).toEqual([])
  })
})
