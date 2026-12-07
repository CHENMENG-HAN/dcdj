import { describe, expect, it } from 'vitest'
import { detectUrl } from './urlDetect.ts'

const kind = (s: string) => detectUrl(s)?.kind

describe('detectUrl', () => {
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?t=10',
    'https://www.youtube.com/shorts/abcdefghijk',
    'https://www.youtube.com/live/abcdefghijk',
    'http://www.youtube.com/embed/dQw4w9WgXcQ',
  ])('treats %s as one video', (u) => expect(kind(u)).toBe('video'))

  it.each([
    'https://www.youtube.com/playlist?list=PL1234567890',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890',
    'https://youtu.be/dQw4w9WgXcQ?list=PL1234567890',
    'https://soundcloud.com/artist/sets/my-set',
    'https://soundcloud.com/artist/sets/my-set?si=abc',
  ])('treats %s as a playlist', (u) => expect(kind(u)).toBe('playlist'))

  it.each([
    'https://soundcloud.com/artist/some-track',
    'https://soundcloud.com/artist/sets',
    'https://www.youtube.com/@somechannel',
    'https://www.youtube.com/',
    'https://youtu.be/',
    'https://example.com/song.mp3',
    'https://notyoutube.com/watch?v=abc',
    'https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
    'HTTP://EXAMPLE.COM/x',
  ])('treats %s as some other link', (u) => expect(kind(u)).toBe('other'))

  it.each(['lofi hip hop', '', '   ', 'youtube.com/watch?v=abc', 'ftp://example.com/x', 'javascript:alert(1)', 'lofi https://youtu.be/dQw4w9WgXcQ', 'https://', 'https:// spaced.example'])(
    'does not treat %j as a link',
    (s) => expect(detectUrl(s)).toBeNull(),
  )

  it.each([
    'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
    'https://open.spotify.com/intl-zh/track/4uLU6hMCjMI75M1A2tKUQC?si=abc',
    'https://open.spotify.com/intl-pt-br/track/4uLU6hMCjMI75M1A2tKUQC',
    'spotify:track:4uLU6hMCjMI75M1A2tKUQC',
  ])('treats %s as one Spotify track', (u) => expect(kind(u)).toBe('spotifyTrack'))

  it.each([
    'https://open.spotify.com/album/1DFixLWuPkv3KT3TnV35m3',
    'https://open.spotify.com/intl-de/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc',
    'spotify:album:1DFixLWuPkv3KT3TnV35m3',
    'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M',
  ])('treats %s as a Spotify album or playlist', (u) => expect(kind(u)).toBe('spotifyList'))

  it.each(['https://open.spotify.com/artist/0OdUWJ0sBjDrqHygGUXeCF', 'https://open.spotify.com/', 'https://open.spotify.com.evil.example/track/abc'])(
    'treats %s as some other link, not Spotify',
    (u) => expect(kind(u)).toBe('other'),
  )

  it('does not treat other spotify: URIs as links', () => {
    expect(detectUrl('spotify:artist:abc')).toBeNull()
  })

  it('trims the input and returns the trimmed url', () => {
    expect(detectUrl('  https://youtu.be/dQw4w9WgXcQ \n')).toEqual({ kind: 'video', url: 'https://youtu.be/dQw4w9WgXcQ' })
  })
})
