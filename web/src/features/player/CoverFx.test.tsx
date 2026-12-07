import { act, render } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEMO_COLORS } from '@/lib/fx/palette.ts'
import type { FxPrefs } from '@/lib/fx/fxPref.ts'
import { mockCanvasContext } from '@/test/canvas.ts'
import { CoverFx } from './CoverFx.tsx'

const palette = { colors: DEMO_COLORS, tint: { h: 200, c: 0.1 } }
const fx = (over: Partial<FxPrefs> = {}): FxPrefs => ({ style: 'liquid', intensity: 80, speed: 100, ...over })

function renderFx(props: { fx?: FxPrefs; reduced?: boolean; scheme?: 'dark' | 'light'; colors?: boolean } = {}) {
  const measureRef = createRef<HTMLElement>()
  const view = render(
    <div>
      <CoverFx fx={props.fx ?? fx()} palette={props.colors === false ? { colors: null, tint: null } : palette} scheme={props.scheme ?? 'dark'} reduced={props.reduced ?? false} measureRef={measureRef} />
      <p ref={measureRef as React.RefObject<HTMLParagraphElement>}>title</p>
    </div>,
  )
  return view
}

describe('CoverFx', () => {
  let mock: ReturnType<typeof mockCanvasContext>
  beforeEach(() => {
    mock = mockCanvasContext()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
  })

  it('shows the old CSS wash for Classic, with no canvas', () => {
    const { container } = renderFx({ fx: fx({ style: 'classic' }) })
    expect(container.querySelector('[data-cover-wash="tinted"]')).toBeInTheDocument()
    expect(container.querySelector('canvas')).toBeNull()
  })

  it.each(['soft', 'aurora', 'neon', 'film', 'liquid'] as const)('draws %s on a decorative canvas', (style) => {
    const { container } = renderFx({ fx: fx({ style }) })
    const root = container.querySelector(`[data-cover-fx="${style}"]`)!
    expect(root).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelector('[data-cover-wash]')).toBeNull()
    expect(container.querySelector('canvas')).toBeInTheDocument()
    expect(mock.calls.some((c) => c.name === 'fillRect' || c.name === 'putImageData')).toBe(true)
  })

  it('applies the intensity as the canvas opacity (0.25 + 0.75 x)', () => {
    const { container, rerender } = renderFx({ fx: fx({ intensity: 0 }) })
    expect(container.querySelector('canvas')!.style.opacity).toBe('0.25')
    rerender(<div />)
    const again = renderFx({ fx: fx({ intensity: 100 }) })
    expect(again.container.querySelector('canvas')!.style.opacity).toBe('1')
  })

  it('uses a neutral backdrop and still draws when the cover has no colors', () => {
    const { container } = renderFx({ colors: false })
    const root = container.querySelector('[data-cover-fx]')!
    expect(root).toHaveAttribute('data-cover-fx-palette', 'neutral')
    expect(root.className).toContain('bg-surface-1')
    expect(mock.calls.some((c) => c.name === 'putImageData')).toBe(true)
  })

  describe('motion', () => {
    it('runs a frame loop for an animated style', () => {
      const raf = vi.spyOn(window, 'requestAnimationFrame')
      const { container } = renderFx()
      expect(container.querySelector('[data-fx-running]')).toHaveAttribute('data-fx-running', 'true')
      expect(raf).toHaveBeenCalled()
    })

    it('draws one still frame and never schedules a frame with reduced motion', () => {
      const raf = vi.spyOn(window, 'requestAnimationFrame')
      const { container } = renderFx({ fx: fx({ style: 'film' }), reduced: true })
      expect(container.querySelector('[data-fx-running]')).toHaveAttribute('data-fx-running', 'false')
      expect(raf).not.toHaveBeenCalled()
      expect(mock.calls.some((c) => c.name === 'fillRect')).toBe(true)
    })

    it('is still at speed 0', () => {
      const raf = vi.spyOn(window, 'requestAnimationFrame')
      const { container } = renderFx({ fx: fx({ speed: 0 }) })
      expect(container.querySelector('[data-fx-running]')).toHaveAttribute('data-fx-running', 'false')
      expect(raf).not.toHaveBeenCalled()
    })

    it('stops while the page is hidden and starts again when it is shown', () => {
      const { container } = renderFx()
      const running = () => container.querySelector('[data-fx-running]')!.getAttribute('data-fx-running')
      expect(running()).toBe('true')
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      act(() => void document.dispatchEvent(new Event('visibilitychange')))
      expect(running()).toBe('false')
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
      act(() => void document.dispatchEvent(new Event('visibilitychange')))
      expect(running()).toBe('true')
    })

    it('cancels its frame when it unmounts (the full-screen view closed)', () => {
      const cancel = vi.spyOn(window, 'cancelAnimationFrame')
      const { unmount } = renderFx()
      unmount()
      expect(cancel).toHaveBeenCalled()
    })

    it('adds the grain layer only for Film, and does not flicker it with reduced motion', () => {
      vi.useFakeTimers()
      const film = renderFx({ fx: fx({ style: 'film' }) })
      expect(film.container.querySelectorAll('canvas')).toHaveLength(2)
      const before = mock.calls.filter((c) => c.name === 'createPattern').length
      act(() => void vi.advanceTimersByTime(500))
      expect(mock.calls.filter((c) => c.name === 'createPattern').length).toBeGreaterThan(before + 3) // ~12 per second
      film.unmount()

      const still = renderFx({ fx: fx({ style: 'film' }), reduced: true })
      const afterMount = mock.calls.filter((c) => c.name === 'createPattern').length
      act(() => void vi.advanceTimersByTime(500))
      expect(mock.calls.filter((c) => c.name === 'createPattern').length).toBe(afterMount)
      still.unmount()

      expect(renderFx({ fx: fx({ style: 'soft' }) }).container.querySelectorAll('canvas')).toHaveLength(1)
    })
  })

  describe('scrim', () => {
    const scrim = (container: HTMLElement) => container.querySelector('[data-cover-fx]')!.getAttribute('data-cover-fx-scrim')

    it('starts at 0.20, is black in dark and white in light', () => {
      const dark = renderFx()
      expect(scrim(dark.container)).toBe('0.20')
      expect(dark.container.innerHTML).toContain('bg-[#000]')
      dark.unmount()
      expect(renderFx({ scheme: 'light' }).container.innerHTML).toContain('bg-[#fff]')
    })

    it('goes up while the text is hard to read and comes down when it is easy', () => {
      vi.useFakeTimers()
      const bright = new Uint8ClampedArray(4 * 16).map((_, i) => (i % 4 === 3 ? 255 : 250))
      mock.ctx.getImageData = (() => ({ data: bright })) as never
      const { container, unmount } = renderFx()
      act(() => void vi.advanceTimersByTime(1100))
      expect(Number(scrim(container))).toBeGreaterThan(0.2)
      act(() => void vi.advanceTimersByTime(10_000))
      expect(scrim(container)).toBe('0.60') // capped
      unmount()

      mock.ctx.getImageData = (() => ({ data: new Uint8ClampedArray(4 * 16).map((_, i) => (i % 4 === 3 ? 255 : 0)) })) as never
      const calm = renderFx()
      act(() => void vi.advanceTimersByTime(3000))
      expect(scrim(calm.container)).toBe('0.15') // floor
    })
  })
})

describe('FxCanvas previews', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('pauses while scrolled out of view when asked to', async () => {
    mockCanvasContext()
    let callback: IntersectionObserverCallback = () => {}
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: IntersectionObserverCallback) {
          callback = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    const { FxCanvas } = await import('@/ui/FxCanvas.tsx')
    const { container } = render(<FxCanvas style="soft" colors={DEMO_COLORS} scheme="dark" intensity={0.8} speed={1} reduced={false} pauseOffscreen mini />)
    const running = () => container.querySelector('[data-fx-running]')!.getAttribute('data-fx-running')
    expect(running()).toBe('true')
    act(() => callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver))
    expect(running()).toBe('false')
    act(() => callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver))
    expect(running()).toBe('true')
  })
})
