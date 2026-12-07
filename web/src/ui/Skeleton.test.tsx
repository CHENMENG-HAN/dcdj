import { render } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { describe, expect, it } from 'vitest'
import { Skeleton } from './Skeleton.tsx'

describe('Skeleton', () => {
  it('is hidden from assistive tech and pulses', () => {
    const { container } = render(<Skeleton className="h-4 w-32" />)
    const el = container.firstElementChild!
    expect(el).toHaveAttribute('aria-hidden', 'true')
    expect(el.className).toContain('animate-pulse')
    expect(el.className).toContain('w-32')
  })

  it('has no axe violations', async () => {
    const { container } = render(<Skeleton className="size-12" />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
