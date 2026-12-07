import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreloadCover } from './usePreloadCover.ts'

const loaded: string[] = []

beforeEach(() => {
  loaded.length = 0
  class FakeImage {
    decoding = ''
    set src(value: string) {
      loaded.push(value)
    }
  }
  vi.stubGlobal('Image', FakeImage)
})
afterEach(() => vi.unstubAllGlobals())

const ART = 'https://i.ytimg.com/vi/abc/mqdefault.jpg'
const large = `/api/cover?u=${encodeURIComponent(ART)}&size=large`

describe('usePreloadCover', () => {
  it('fetches the large cover when a track becomes current, once per track', () => {
    const { rerender } = renderHook(({ src }) => usePreloadCover(src), { initialProps: { src: ART as string | undefined } })
    expect(loaded).toEqual([large])
    rerender({ src: ART })
    expect(loaded).toEqual([large])
    rerender({ src: 'https://i.ytimg.com/vi/xyz/mqdefault.jpg' })
    expect(loaded).toHaveLength(2)
    expect(loaded[1]).toContain('&size=large')
  })

  it('does nothing without a cover, or for covers that have no large variant', () => {
    renderHook(() => usePreloadCover(undefined))
    renderHook(() => usePreloadCover(''))
    renderHook(() => usePreloadCover('data:image/svg+xml;utf8,%3Csvg%2F%3E'))
    renderHook(() => usePreloadCover('/local.png'))
    expect(loaded).toEqual([])
  })
})
