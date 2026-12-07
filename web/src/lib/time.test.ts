import { beforeEach, describe, expect, it } from 'vitest'
import type { HistoryItem } from '@/types.ts'
import { localeStore } from './locale.ts'
import { dayLabel, daysAgo, formatRelative, groupByDay } from './time.ts'

const NOW = new Date(2026, 10, 21, 15, 30) // 21 Nov 2026, local
const entry = (id: string, at: Date): HistoryItem => ({ id, title: id, url: 'u', durationMs: 1, requestedBy: { id: '1', name: 'Mei' }, playedAt: at.toISOString() })

beforeEach(() => localeStore.set('zh-TW'))

describe('daysAgo', () => {
  it('counts calendar days, not 24-hour spans', () => {
    expect(daysAgo(new Date(2026, 10, 21, 0, 1), NOW)).toBe(0)
    expect(daysAgo(new Date(2026, 10, 20, 23, 59), NOW)).toBe(1)
    expect(daysAgo(new Date(2026, 10, 14, 12), NOW)).toBe(7)
  })
})

describe('formatRelative', () => {
  const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()
  it('is localized: minutes, hours, days', () => {
    expect(formatRelative(ago(12 * 60_000), NOW)).toBe('12 分鐘前')
    expect(formatRelative(ago(3 * 3_600_000), NOW)).toBe('3 小時前')
    expect(formatRelative(ago(3 * 86_400_000), NOW)).toBe('3 天前')
    localeStore.set('en')
    expect(formatRelative(ago(12 * 60_000), NOW)).toMatch(/^12 min\. ago$/)
  })
  it('calls the last moments "now"', () => {
    expect(formatRelative(ago(10_000), NOW)).toMatch(/現在|now/)
  })
})

describe('dayLabel', () => {
  it('says today and yesterday, else a date (with the year only for another year)', () => {
    expect(dayLabel(new Date(2026, 10, 21, 9), NOW)).toBe('今天')
    expect(dayLabel(new Date(2026, 10, 20, 9), NOW)).toBe('昨天')
    expect(dayLabel(new Date(2026, 10, 15, 9), NOW)).toMatch(/11月15日/)
    expect(dayLabel(new Date(2026, 10, 15, 9), NOW)).not.toMatch(/2026/)
    expect(dayLabel(new Date(2025, 11, 31, 9), NOW)).toMatch(/2025/)
    localeStore.set('en')
    expect(dayLabel(new Date(2026, 10, 21, 9), NOW)).toBe('Today')
    expect(dayLabel(new Date(2026, 10, 20, 9), NOW)).toBe('Yesterday')
    expect(dayLabel(new Date(2026, 10, 15, 9), NOW)).toMatch(/November 15/)
  })
})

describe('groupByDay', () => {
  it('groups consecutive entries of one local day, keeping the order', () => {
    const groups = groupByDay([entry('a', new Date(2026, 10, 21, 14)), entry('b', new Date(2026, 10, 21, 9)), entry('c', new Date(2026, 10, 20, 23)), entry('d', new Date(2026, 10, 19, 1))])
    expect(groups.map((g) => [g.key, g.items.map((i) => i.id)])).toEqual([
      ['2026-11-21', ['a', 'b']],
      ['2026-11-20', ['c']],
      ['2026-11-19', ['d']],
    ])
  })
  it('is empty for no entries', () => expect(groupByDay([])).toEqual([]))
})
