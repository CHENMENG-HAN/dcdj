import { describe, expect, it } from 'vitest'
import { formatTime, hueFrom, initial } from './format.ts'

describe('formatTime', () => {
  it('formats m:ss and h:mm:ss', () => {
    expect(formatTime(0)).toBe('0:00')
    expect(formatTime(83_000)).toBe('1:23')
    expect(formatTime(3_723_000)).toBe('1:02:03')
  })
  it('clamps negatives and floors fractions', () => {
    expect(formatTime(-5)).toBe('0:00')
    expect(formatTime(59_999)).toBe('0:59')
  })
})

describe('initial / hueFrom', () => {
  it('picks the first visible character, including CJK', () => {
    expect(initial('  hello')).toBe('H')
    expect(initial('祈りの唄')).toBe('祈')
    expect(initial('')).toBe('?')
  })
  it('is deterministic and within range', () => {
    expect(hueFrom('abc')).toBe(hueFrom('abc'))
    for (const s of ['a', '祈りの唄', 'Horimiya OP']) {
      expect(hueFrom(s)).toBeGreaterThanOrEqual(0)
      expect(hueFrom(s)).toBeLessThan(360)
    }
  })
})
