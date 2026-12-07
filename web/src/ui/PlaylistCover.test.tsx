import { render } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { describe, expect, it } from 'vitest'
import { PlaylistCover } from './PlaylistCover.tsx'

const art = (n: number) => `https://i.ytimg.com/vi/${n}/hq.jpg`
const proxied = (n: number) => `/api/cover?u=${encodeURIComponent(art(n))}`
const srcs = (c: HTMLElement) => Array.from(c.querySelectorAll('img')).map((i) => i.getAttribute('src'))

describe('PlaylistCover', () => {
  it('makes a 2x2 collage of four covers, through the cover proxy', () => {
    const { container } = render(<PlaylistCover covers={[art(1), art(2), art(3), art(4)]} />)
    expect(container.firstElementChild).toHaveAttribute('data-playlist-cover', 'collage')
    expect(container.firstElementChild).toHaveClass('grid-cols-2', 'grid-rows-2')
    expect(srcs(container)).toEqual([proxied(1), proxied(2), proxied(3), proxied(4)])
  })

  it('ignores covers after the fourth', () => {
    const { container } = render(<PlaylistCover covers={[art(1), art(2), art(3), art(4), art(5)]} />)
    expect(srcs(container)).toHaveLength(4)
  })

  it.each([1, 2, 3])('fills the whole box with the first cover when there are %i', (n) => {
    const { container } = render(<PlaylistCover covers={[art(1), art(2), art(3)].slice(0, n)} />)
    expect(container.firstElementChild).toHaveAttribute('data-playlist-cover', 'single')
    expect(srcs(container)).toEqual([proxied(1)])
  })

  it('shows a music note on the surface colour when there are none', () => {
    const { container } = render(<PlaylistCover covers={[]} />)
    expect(container.firstElementChild).toHaveAttribute('data-playlist-cover', 'empty')
    expect(container.firstElementChild).toHaveClass('bg-surface-2')
    expect(container.querySelector('svg')).not.toBeNull()
    expect(container.querySelector('img')).toBeNull()
  })

  it('takes its size from the host', () => {
    const { container } = render(<PlaylistCover covers={[]} className="size-40" />)
    expect(container.firstElementChild).toHaveClass('size-40')
  })

  it('has no axe violations in any state', async () => {
    const { container } = render(
      <div>
        <PlaylistCover covers={[]} />
        <PlaylistCover covers={[art(1)]} />
        <PlaylistCover covers={[art(1), art(2), art(3), art(4)]} />
      </div>,
    )
    expect(await axe(container)).toHaveNoViolations()
  })
})
