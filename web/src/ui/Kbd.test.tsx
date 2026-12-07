import { render, screen } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { describe, expect, it } from 'vitest'
import { Kbd } from './Kbd.tsx'

describe('Kbd', () => {
  it('renders the shortcut in a kbd element', () => {
    render(<Kbd>Ctrl+K</Kbd>)
    expect(screen.getByText('Ctrl+K').tagName).toBe('KBD')
  })

  it('has no axe violations', async () => {
    const { container } = render(<Kbd>/</Kbd>)
    expect(await axe(container)).toHaveNoViolations()
  })
})
