import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { IconButton } from './IconButton.tsx'

describe('IconButton', () => {
  it('is named by aria-label and fires onPress', async () => {
    const onPress = vi.fn()
    render(
      <IconButton aria-label="Play" onPress={onPress}>
        <svg aria-hidden />
      </IconButton>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('reports toggle state through aria-pressed', () => {
    render(
      <IconButton aria-label="Shuffle" pressed>
        <svg aria-hidden />
      </IconButton>,
    )
    expect(screen.getByRole('button', { name: 'Shuffle' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('is inert when disabled', async () => {
    const onPress = vi.fn()
    render(
      <IconButton aria-label="Next" isDisabled onPress={onPress}>
        <svg aria-hidden />
      </IconButton>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(onPress).not.toHaveBeenCalled()
  })

  it('has no axe violations', async () => {
    const { container } = render(
      <IconButton aria-label="Play" tone="primary" size="lg">
        <svg aria-hidden />
      </IconButton>,
    )
    expect(await axe(container)).toHaveNoViolations()
  })
})
