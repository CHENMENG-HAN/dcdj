import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { Button } from './Button.tsx'

describe('Button', () => {
  it('renders its label and fires onPress', async () => {
    const onPress = vi.fn()
    render(<Button onPress={onPress}>Save</Button>)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('can be pressed with the keyboard', async () => {
    const onPress = vi.fn()
    render(<Button onPress={onPress}>Save</Button>)
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('does nothing while disabled', async () => {
    const onPress = vi.fn()
    render(
      <Button isDisabled onPress={onPress}>
        Save
      </Button>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onPress).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('ignores presses while pending and shows a spinner', async () => {
    const onPress = vi.fn()
    render(
      <Button isPending onPress={onPress}>
        Save
      </Button>,
    )
    const button = screen.getByRole('button', { name: /Save/ })
    await userEvent.click(button)
    expect(onPress).not.toHaveBeenCalled()
    expect(button.querySelector('svg')).not.toBeNull()
  })

  it('shows only the spinner on a pending icon-only button', () => {
    render(
      <Button iconOnly isPending aria-label="Remove">
        <svg data-testid="icon" />
      </Button>,
    )
    expect(screen.queryByTestId('icon')).toBeNull()
    expect(screen.getByRole('button', { name: 'Remove' }).querySelector('svg')).not.toBeNull()
  })

  it('names an icon-only button by its aria-label', () => {
    render(
      <Button iconOnly aria-label="Close">
        <span aria-hidden>x</span>
      </Button>,
    )
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it.each(['primary', 'secondary', 'ghost', 'danger'] as const)('has no axe violations (%s)', async (variant) => {
    const { container } = render(<Button variant={variant}>Label</Button>)
    expect(await axe(container)).toHaveNoViolations()
  })
})
