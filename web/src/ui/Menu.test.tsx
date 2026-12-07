import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { Button } from './Button.tsx'
import { Menu } from './Menu.tsx'

function setup(onAction = vi.fn()) {
  const view = render(
    <Menu
      aria-label="Server"
      trigger={<Button>Open</Button>}
      items={[
        { id: 'a', label: 'Alpha', onAction },
        { id: 'b', label: 'Beta', isDisabled: true },
        { id: 'c', label: 'Remove', tone: 'danger', separatorBefore: true },
      ]}
    />,
  )
  return { ...view, onAction }
}

describe('Menu', () => {
  it('opens from the trigger and runs an item action', async () => {
    const { onAction } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Alpha' }))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens with the keyboard and closes on Escape', async () => {
    setup()
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('marks disabled items', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('menuitem', { name: 'Beta' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('marks the selected item as the current choice', async () => {
    render(
      <Menu
        aria-label="Server"
        trigger={<Button>Open</Button>}
        selectedId="b"
        items={[
          { id: 'a', label: 'Alpha' },
          { id: 'b', label: 'Beta' },
        ]}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('menuitemradio', { name: 'Beta' })).toBeChecked()
    expect(screen.getByRole('menuitemradio', { name: 'Alpha' })).not.toBeChecked()
  })

  it('has no axe violations when open', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('Menu radioGroup', () => {
  function radio(onChange = vi.fn(), selectedId = 'b') {
    render(
      <Menu
        aria-label="Settings"
        trigger={<Button>Open</Button>}
        radioGroup={{
          label: 'Look',
          options: [
            { id: 'a', label: 'Alpha' },
            { id: 'b', label: 'Beta' },
          ],
          selectedId,
          onChange,
        }}
        items={[{ id: 'out', label: 'Out' }]}
      />,
    )
    return onChange
  }

  it('renders a labelled group of radio items with the current one checked, apart from the plain items', async () => {
    radio()
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('group', { name: 'Look' })).toBeInTheDocument()
    expect(screen.getByRole('menuitemradio', { name: 'Beta' })).toBeChecked()
    expect(screen.getByRole('menuitemradio', { name: 'Alpha' })).not.toBeChecked()
    expect(screen.getByRole('menuitem', { name: 'Out' })).toBeInTheDocument()
  })

  it('reports the chosen id and closes', async () => {
    const onChange = radio()
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Alpha' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('a')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('has no axe violations', async () => {
    radio()
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('Menu with a submenu', () => {
  function withSubmenu(onPick = vi.fn()) {
    render(
      <Menu
        aria-label="Server"
        trigger={<Button>Open</Button>}
        items={[
          { id: 'a', label: 'Alpha' },
          { id: 'sub', label: 'Add to playlist', separatorBefore: true, submenu: { label: 'Playlists', items: [{ id: 'new', label: 'New playlist…' }, { id: 'p1', label: 'Lofi', hint: '6 songs', onAction: onPick }] } },
        ]}
      />,
    )
    return { onPick }
  }

  it('opens the submenu with the right arrow and runs a row of it, closing the whole menu', async () => {
    const { onPick } = withSubmenu()
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowRight}')
    expect(await screen.findByRole('menu', { name: 'Add to playlist' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /Lofi/ })).toHaveTextContent('6 songs')
    await userEvent.click(screen.getByRole('menuitem', { name: /Lofi/ }))
    expect(onPick).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens the submenu when its row is clicked, and has no axe violations open', async () => {
    withSubmenu()
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Add to playlist' }))
    expect(await screen.findByRole('menu', { name: 'Add to playlist' })).toBeInTheDocument()
    expect(await axe(document.body)).toHaveNoViolations()
  })
})
