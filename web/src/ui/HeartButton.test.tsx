import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'
import { localeStore } from '@/lib/locale.ts'
import { HeartButton } from './HeartButton.tsx'

beforeEach(() => {
  localeStore.set('zh-TW')
})

describe('HeartButton', () => {
  it('sets aria-pressed, localized labels, and calls onPress', async () => {
    const onPress = vi.fn()
    const { rerender } = render(<HeartButton liked={false} title="Blue Bird" onPress={onPress} />)

    const unlikedBtn = screen.getByRole('button', { name: '喜歡《Blue Bird》' })
    expect(unlikedBtn).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(unlikedBtn)
    expect(onPress).toHaveBeenCalledOnce()

    rerender(<HeartButton liked title="Blue Bird" onPress={onPress} />)
    const likedBtn = screen.getByRole('button', { name: '取消喜歡《Blue Bird》' })
    expect(likedBtn).toHaveAttribute('aria-pressed', 'true')
  })

  it('only applies hover-reveal hiding when reveal is true and unliked', () => {
    const { rerender } = render(<HeartButton liked={false} title="Song" onPress={vi.fn()} reveal />)
    expect(screen.getByRole('button', { name: '喜歡《Song》' }).className).toContain('opacity-0')

    rerender(<HeartButton liked title="Song" onPress={vi.fn()} reveal />)
    expect(screen.getByRole('button', { name: '取消喜歡《Song》' }).className).not.toContain('opacity-0')
  })

  it('has no axe violations', async () => {
    const { container } = render(<HeartButton liked title="Song" onPress={vi.fn()} />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
