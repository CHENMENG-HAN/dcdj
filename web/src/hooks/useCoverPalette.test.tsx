import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockCanvasContext } from '@/test/canvas.ts'
import { clearCoverPaletteCache, useCoverPalette } from './useCoverPalette.ts'

/** Images never load in jsdom: this stand-in fires `onload` as soon as `src` is set. */
class LoadingImage {
  onload: (() => void) | null = null
  set src(_v: string) {
    queueMicrotask(() => this.onload?.())
  }
}

function Probe({ src }: { src?: string }) {
  const p = useCoverPalette(src)
  return <p data-testid="out">{p.colors ? `${p.colors.length} colors, tint ${p.tint ? 'yes' : 'no'}` : 'none'}</p>
}

describe('useCoverPalette', () => {
  beforeEach(() => {
    clearCoverPaletteCache()
    vi.stubGlobal('Image', LoadingImage)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('has no palette without a cover', () => {
    render(<Probe />)
    expect(screen.getByTestId('out')).toHaveTextContent('none')
  })

  it('reads five colors and the classic tint from the cover pixels', async () => {
    const mock = mockCanvasContext()
    mock.ctx.getImageData = ((_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4)
      for (let i = 0; i < data.length; i += 4) data.set([i % 8 ? 220 : 30, 40, i % 8 ? 40 : 200, 255], i)
      return { data }
    }) as never
    render(<Probe src="https://i.ytimg.com/a.jpg" />)
    await waitFor(() => expect(screen.getByTestId('out')).toHaveTextContent('5 colors, tint yes'))
  })

  it('stays "none" when the canvas cannot be read (no context, or tainted)', async () => {
    render(<Probe src="https://i.ytimg.com/b.jpg" />)
    await new Promise((r) => setTimeout(r, 10))
    expect(screen.getByTestId('out')).toHaveTextContent('none')
  })

  it('reuses a cover it has already read', async () => {
    const mock = mockCanvasContext()
    mock.ctx.getImageData = ((_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) })) as never
    const first = render(<Probe src="https://i.ytimg.com/c.jpg" />)
    await waitFor(() => expect(screen.getByTestId('out')).toHaveTextContent('5 colors'))
    first.unmount()
    const spy = vi.fn()
    vi.stubGlobal('Image', class { constructor() { spy() } })
    render(<Probe src="https://i.ytimg.com/c.jpg" />)
    expect(screen.getByTestId('out')).toHaveTextContent('5 colors')
    expect(spy).not.toHaveBeenCalled()
  })
})
