import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { Slider } from './Slider.tsx'

describe('Slider', () => {
  it('exposes a labelled slider with its value', () => {
    render(<Slider aria-label="Volume" defaultValue={40} />)
    expect(screen.getByRole('slider', { name: 'Volume' })).toHaveValue('40')
  })

  it('moves with the arrow keys', async () => {
    const onChange = vi.fn()
    render(<Slider aria-label="Volume" defaultValue={40} onChange={onChange} />)
    await userEvent.tab()
    await userEvent.keyboard('{ArrowRight}')
    expect(onChange).toHaveBeenLastCalledWith(41)
  })

  it('uses the given aria-valuetext', () => {
    const { rerender } = render(<Slider aria-label="Progress" value={42} aria-valuetext="0 分 42 秒,共 3 分 51 秒" />)
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '0 分 42 秒,共 3 分 51 秒')
    rerender(<Slider aria-label="Progress" value={43} aria-valuetext="0 分 43 秒,共 3 分 51 秒" />)
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '0 分 43 秒,共 3 分 51 秒')
  })

  it('is disabled when asked', () => {
    render(<Slider aria-label="Volume" defaultValue={40} isDisabled />)
    expect(screen.getByRole('slider')).toBeDisabled()
  })

  describe('vertical', () => {
    it('is a vertical slider: its group fills the height, and up raises the value', async () => {
      const onChange = vi.fn()
      const { container } = render(<Slider aria-label="Volume" orientation="vertical" defaultValue={40} onChange={onChange} />)
      expect(screen.getByRole('slider', { name: 'Volume' })).toHaveAttribute('aria-orientation', 'vertical')
      expect(container.firstElementChild).toHaveClass('h-full')
      expect(container.firstElementChild).not.toHaveClass('w-full')
      await userEvent.tab()
      await userEvent.keyboard('{ArrowUp}')
      expect(onChange).toHaveBeenLastCalledWith(41)
      await userEvent.keyboard('{ArrowDown}{ArrowDown}')
      expect(onChange).toHaveBeenLastCalledWith(39)
    })

    it('fills its track from the bottom by the value, and keeps the thumb centered across it', () => {
      const { container } = render(<Slider aria-label="Volume" orientation="vertical" minValue={0} maxValue={150} defaultValue={75} />)
      const fill = container.querySelector<HTMLElement>('.bottom-0')!
      expect(fill.style.height).toBe('50%')
      expect(container.querySelector('[class*="left-1/2"]')).not.toBeNull()
    })

    it('has no axe violations', async () => {
      const { container } = render(<Slider aria-label="Volume" orientation="vertical" defaultValue={40} />)
      expect(await axe(container)).toHaveNoViolations()
    })
  })

  it('has no axe violations', async () => {
    const { container } = render(<Slider aria-label="Volume" defaultValue={40} />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
