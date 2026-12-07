import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it } from 'vitest'
import { Button } from './Button.tsx'
import { Tooltip } from './Tooltip.tsx'

describe('Tooltip', () => {
  // Keep first: once any tooltip has opened, React Aria skips the delay for a short warm-up window.
  it('waits 500ms before opening on hover', async () => {
    render(
      <Tooltip content="Hover tip">
        <Button>Trigger</Button>
      </Tooltip>,
    )
    // React Aria only opens hover tooltips once it has seen pointer movement (modality = pointer).
    await userEvent.pointer({ target: document.body })
    await userEvent.hover(screen.getByRole('button'))
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(await screen.findByRole('tooltip', undefined, { timeout: 1500 })).toHaveTextContent('Hover tip')
  })

  it('opens on keyboard focus with the text and shortcut', async () => {
    render(
      <Tooltip content="Play" shortcut="Space">
        <Button>Trigger</Button>
      </Tooltip>,
    )
    await userEvent.tab()
    const tip = await screen.findByRole('tooltip')
    expect(tip).toHaveTextContent('Play')
    expect(tip).toHaveTextContent('Space')
  })

  it('has no axe violations while open', async () => {
    const { container } = render(
      <Tooltip content="Play">
        <Button>Trigger</Button>
      </Tooltip>,
    )
    await userEvent.tab()
    await screen.findByRole('tooltip')
    expect(await axe(container)).toHaveNoViolations()
  })
})
