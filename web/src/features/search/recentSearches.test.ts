import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addRecent, MAX_RECENT, readRecent, removeRecent } from './recentSearches.ts'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('recent searches', () => {
  it('keeps the newest first and moves a repeated query to the front, ignoring case and spaces at the ends', () => {
    addRecent('lofi')
    addRecent('jazz')
    expect(addRecent('  LOFI ')).toEqual(['LOFI', 'jazz'])
    expect(readRecent()).toEqual(['LOFI', 'jazz'])
  })

  it('keeps at most 8', () => {
    for (let i = 1; i <= 12; i++) addRecent(`query ${i}`)
    const list = readRecent()
    expect(list).toHaveLength(MAX_RECENT)
    expect(list[0]).toBe('query 12')
    expect(list.at(-1)).toBe('query 5')
  })

  it('removes one entry', () => {
    addRecent('a1')
    addRecent('b2')
    expect(removeRecent('a1')).toEqual(['b2'])
    expect(readRecent()).toEqual(['b2'])
  })

  it('ignores blank queries', () => {
    expect(addRecent('   ')).toEqual([])
  })

  it('survives corrupt stored data', () => {
    localStorage.setItem('dcdj:recent-searches', '{not json')
    expect(readRecent()).toEqual([])
    localStorage.setItem('dcdj:recent-searches', '{"a":1}')
    expect(readRecent()).toEqual([])
    localStorage.setItem('dcdj:recent-searches', JSON.stringify(['ok', 3, null, '  ']))
    expect(readRecent()).toEqual(['ok'])
  })

  it('does not throw when storage throws on read or write', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(readRecent()).toEqual([])
    expect(() => addRecent('lofi')).not.toThrow()
    expect(addRecent('lofi')).toEqual(['lofi'])
    expect(() => removeRecent('lofi')).not.toThrow()
  })
})
