import { describe, expect, it } from 'vitest'
import { coverSrc } from './cover.ts'

describe('coverSrc', () => {
  it('sends remote artwork through the same-origin proxy, URL-encoded', () => {
    expect(coverSrc('https://i.ytimg.com/vi/abc/mqdefault.jpg?x=1&y=2')).toBe('/api/cover?u=https%3A%2F%2Fi.ytimg.com%2Fvi%2Fabc%2Fmqdefault.jpg%3Fx%3D1%26y%3D2')
  })

  it('leaves inline and relative images alone (stories, mocks)', () => {
    expect(coverSrc('data:image/svg+xml;utf8,%3Csvg%2F%3E')).toBe('data:image/svg+xml;utf8,%3Csvg%2F%3E')
    expect(coverSrc('/local.png')).toBe('/local.png')
  })

  it('does not proxy plain http (the proxy would refuse it anyway)', () => {
    expect(coverSrc('http://i.ytimg.com/x.jpg')).toBe('http://i.ytimg.com/x.jpg')
  })

  it('returns nothing for a missing cover', () => {
    expect(coverSrc(undefined)).toBeUndefined()
    expect(coverSrc('')).toBeUndefined()
  })
})

describe('coverSrc size=large', () => {
  const ART = 'https://i.ytimg.com/vi/abc/mqdefault.jpg'

  it('asks the proxy for the large variant', () => {
    expect(coverSrc(ART, { size: 'large' })).toBe(`/api/cover?u=${encodeURIComponent(ART)}&size=large`)
  })

  it('is the same URL as the small one when no size is given', () => {
    expect(coverSrc(ART, {})).toBe(coverSrc(ART))
    expect(coverSrc(ART)).not.toContain('size=')
  })

  it('leaves inline, relative, http and missing covers alone', () => {
    expect(coverSrc('data:image/svg+xml;utf8,%3Csvg%2F%3E', { size: 'large' })).toBe('data:image/svg+xml;utf8,%3Csvg%2F%3E')
    expect(coverSrc('/local.png', { size: 'large' })).toBe('/local.png')
    expect(coverSrc('http://i.ytimg.com/x.jpg', { size: 'large' })).toBe('http://i.ytimg.com/x.jpg')
    expect(coverSrc(undefined, { size: 'large' })).toBeUndefined()
  })
})
