import { describe, expect, it } from 'vitest'
import { track } from '@/test/fixtures.ts'
import { isQueued, queuedKeys, trackKey } from './trackKey.ts'

describe('trackKey', () => {
  it('gives every URL form of one YouTube video the same key', () => {
    const id = 'dQw4w9WgXcQ'
    const forms = [
      `https://www.youtube.com/watch?v=${id}`,
      `https://youtube.com/watch?v=${id}&t=42s`,
      `https://m.youtube.com/watch?v=${id}&list=PL123456&index=2`,
      `https://music.youtube.com/watch?v=${id}`,
      `https://youtu.be/${id}`,
      `https://youtu.be/${id}?si=abc`,
      `http://www.youtube.com/embed/${id}`,
      `https://www.youtube.com/shorts/${id}`,
      `  https://www.youtube.com/watch?v=${id}  `,
    ]
    for (const f of forms) expect(trackKey(f), f).toBe(`yt:${id}`)
  })

  it('tells different videos apart', () => {
    expect(trackKey('https://youtu.be/aaaaaaaaaaa')).not.toBe(trackKey('https://youtu.be/bbbbbbbbbbb'))
  })

  it('falls back to the URL without scheme, www, fragment and trailing slash', () => {
    expect(trackKey('https://www.Example.com/a/b/#top')).toBe(trackKey('http://example.com/a/b'))
    expect(trackKey('https://soundcloud.com/artist/track')).not.toBe(trackKey('https://soundcloud.com/artist/other'))
    expect(trackKey('https://example.test/c1')).not.toBe(trackKey('https://example.test/c2'))
  })

  it('keeps the query for non-YouTube links, since it can select the media', () => {
    expect(trackKey('https://example.com/play?id=1')).not.toBe(trackKey('https://example.com/play?id=2'))
  })

  it('does not throw on text that is not a URL', () => {
    expect(trackKey('not a url')).toBe('raw:not a url')
    expect(trackKey('')).toBe('raw:')
  })

  it('does not mistake a youtube path without an id for a video', () => {
    expect(trackKey('https://www.youtube.com/watch')).toBe('url:youtube.com/watch')
  })
})

describe('queuedKeys / isQueued', () => {
  const current = track(1, { url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa' })
  const queue = [track(2, { url: 'https://youtu.be/bbbbbbbbbbb' }), track(3, { url: 'https://example.test/c3' })]

  it('counts the current track and every upcoming one, across URL forms', () => {
    const keys = queuedKeys(current, queue)
    expect(isQueued(keys, 'https://youtu.be/aaaaaaaaaaa')).toBe(true)
    expect(isQueued(keys, 'https://www.youtube.com/watch?v=bbbbbbbbbbb&t=5')).toBe(true)
    expect(isQueued(keys, 'https://example.test/c3')).toBe(true)
    expect(isQueued(keys, 'https://youtu.be/ccccccccccc')).toBe(false)
  })

  it('works with nothing playing', () => {
    expect(queuedKeys(null, []).size).toBe(0)
    expect(isQueued(queuedKeys(null, queue), 'https://youtu.be/bbbbbbbbbbb')).toBe(true)
  })
})
