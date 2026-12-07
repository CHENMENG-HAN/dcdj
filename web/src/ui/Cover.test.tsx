import { fireEvent, render } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { describe, expect, it } from 'vitest'
import { Cover } from './Cover.tsx'

describe('Cover', () => {
  it('loads https artwork through the same-origin proxy and shows a skeleton until it loads', () => {
    const { container } = render(<Cover src="https://i.ytimg.com/vi/x/hq.jpg" />)
    const img = container.querySelector('img')!
    expect(img.getAttribute('src')).toBe(`/api/cover?u=${encodeURIComponent('https://i.ytimg.com/vi/x/hq.jpg')}`)
    expect(container.querySelector('[data-skeleton]')).not.toBeNull()
    fireEvent.load(img)
    expect(container.querySelector('[data-skeleton]')).toBeNull()
    expect(container.firstElementChild).toHaveAttribute('data-cover', 'loaded')
  })

  it('falls back to the music note when the image fails', () => {
    const { container } = render(<Cover src="https://example.com/bad.jpg" />)
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    expect(container.firstElementChild).toHaveAttribute('data-cover', 'fallback')
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('shows the fallback without a source and recovers when a source arrives', () => {
    const { container, rerender } = render(<Cover />)
    expect(container.firstElementChild).toHaveAttribute('data-cover', 'fallback')
    rerender(<Cover src="https://example.com/a.jpg" />)
    expect(container.querySelector('img')).not.toBeNull()
  })

  it('has no axe violations', async () => {
    const { container } = render(<Cover src="https://example.com/a.jpg" />)
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('Cover size="large"', () => {
  const ART = 'https://i.ytimg.com/vi/x/hq.jpg'
  const small = `/api/cover?u=${encodeURIComponent(ART)}`

  it('layers the large image over the regular one and fades it in once loaded', () => {
    const { container } = render(<Cover src={ART} size="large" />)
    const [base, big] = Array.from(container.querySelectorAll('img'))
    expect(base!.getAttribute('src')).toBe(small)
    expect(big!.getAttribute('src')).toBe(`${small}&size=large`)
    expect(big).toHaveClass('opacity-0')
    // The regular image shows first; the large one arrives later and takes over.
    fireEvent.load(base!)
    expect(container.firstElementChild).toHaveAttribute('data-cover', 'loaded')
    expect(base).toHaveClass('opacity-100')
    expect(big).toHaveClass('opacity-0')
    fireEvent.load(big!)
    expect(big).toHaveClass('opacity-100', 'transition-opacity', 'motion-reduce:transition-none')
  })

  it('keeps showing the regular image when the large one fails', () => {
    const { container } = render(<Cover src={ART} size="large" />)
    const [base, big] = Array.from(container.querySelectorAll('img'))
    fireEvent.load(base!)
    fireEvent.error(big!)
    expect(container.firstElementChild).toHaveAttribute('data-cover', 'loaded')
    expect(base).toHaveClass('opacity-100')
    expect(big).toHaveClass('opacity-0')
  })

  it('shows the large one alone when only it loads, and the fallback when both fail', () => {
    const a = render(<Cover src={ART} size="large" />)
    const [base, big] = Array.from(a.container.querySelectorAll('img'))
    fireEvent.error(base!)
    fireEvent.load(big!)
    expect(a.container.firstElementChild).toHaveAttribute('data-cover', 'loaded')
    a.unmount()

    const b = render(<Cover src={ART} size="large" />)
    const [base2, big2] = Array.from(b.container.querySelectorAll('img'))
    fireEvent.error(base2!)
    expect(b.container.firstElementChild).not.toHaveAttribute('data-cover', 'fallback')
    fireEvent.error(big2!)
    expect(b.container.firstElementChild).toHaveAttribute('data-cover', 'fallback')
  })

  it('renders a single image for covers with no large variant, and when no size is asked', () => {
    expect(render(<Cover src="data:image/svg+xml;utf8,%3Csvg%2F%3E" size="large" />).container.querySelectorAll('img')).toHaveLength(1)
    expect(render(<Cover src={ART} />).container.querySelectorAll('img')).toHaveLength(1)
  })

  it('has no axe violations', async () => {
    const { container } = render(<Cover src={ART} size="large" />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
