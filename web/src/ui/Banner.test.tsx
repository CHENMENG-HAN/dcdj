import { render, screen } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { Banner } from './Banner.tsx'

describe('Banner', () => {
  it('renders its message and action in a status region', () => {
    const onPress = vi.fn()
    render(<Banner action={{ label: '重試', onPress }}>無法連線到伺服器</Banner>)
    expect(screen.getByRole('status')).toHaveTextContent('無法連線到伺服器')
    screen.getByRole('button', { name: '重試' }).click()
    expect(onPress).toHaveBeenCalledOnce()
  })

  it.each(['warning', 'info'] as const)('has no axe violations (%s)', async (tone) => {
    const { container } = render(<Banner tone={tone}>Message</Banner>)
    expect(await axe(container)).toHaveNoViolations()
  })
})
