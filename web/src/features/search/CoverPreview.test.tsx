import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CoverPreview, PREVIEW_DELAY_MS } from './CoverPreview.tsx'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const TITLE = 'A very long title that is only shown in full in the preview'
const enter = (el: Element, pointerType = 'mouse') => fireEvent.pointerEnter(el, { pointerType })
const preview = () => screen.queryByText(TITLE)

function setup() {
  render(
    <CoverPreview title={TITLE}>
      <span data-testid="cover">cover</span>
    </CoverPreview>,
  )
  return screen.getByTestId('cover').parentElement!
}

describe('CoverPreview', () => {
  it('floats out the full title after 600ms on the cover, not before', () => {
    const anchor = setup()
    enter(anchor)
    act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS - 1))
    expect(preview()).toBeNull()
    act(() => void vi.advanceTimersByTime(1))
    expect(preview()).toBeInTheDocument()
  })

  it('goes away when the pointer leaves, and never shows if it leaves early', () => {
    const anchor = setup()
    enter(anchor)
    act(() => void vi.advanceTimersByTime(300))
    fireEvent.pointerLeave(anchor)
    act(() => void vi.advanceTimersByTime(1000))
    expect(preview()).toBeNull()
    enter(anchor)
    act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS))
    expect(preview()).toBeInTheDocument()
    fireEvent.pointerLeave(anchor)
    expect(preview()).toBeNull()
  })

  it('closes when the row is pressed (the click adds it)', () => {
    const anchor = setup()
    enter(anchor)
    act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS))
    fireEvent.pointerDown(anchor)
    expect(preview()).toBeNull()
  })

  it('ignores touch', () => {
    const anchor = setup()
    enter(anchor, 'touch')
    act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS * 3))
    expect(preview()).toBeNull()
  })

  it('is hidden from assistive technology and holds nothing focusable', () => {
    const anchor = setup()
    enter(anchor)
    act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS))
    const popover = preview()!.closest('[aria-hidden="true"]')
    expect(popover).not.toBeNull()
    expect(popover!.querySelector('button, a, input, [tabindex]')).toBeNull()
  })
})
