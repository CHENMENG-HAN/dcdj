import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { DisabledReason } from './DisabledReason.tsx'
import { NumberField } from './NumberField.tsx'
import { SegmentedControl } from './SegmentedControl.tsx'
import { Select } from './Select.tsx'
import { Switch } from './Switch.tsx'
import { Tab, TabList, TabPanel, Tabs } from './Tabs.tsx'
import { Button } from './Button.tsx'

describe('Switch', () => {
  function Host({ disabled = false }: { disabled?: boolean }) {
    const [on, setOn] = useState(false)
    return <Switch aria-label="Autoplay" isSelected={on} onChange={setOn} isDisabled={disabled} />
  }

  it('is a switch that Space and a click toggle', async () => {
    render(<Host />)
    const sw = screen.getByRole('switch', { name: 'Autoplay' })
    expect(sw).not.toBeChecked()
    await userEvent.click(sw)
    expect(sw).toBeChecked()
    sw.focus()
    await userEvent.keyboard(' ')
    expect(sw).not.toBeChecked()
  })

  it('does nothing when disabled, and has no axe violations', async () => {
    const { container } = render(<Host disabled />)
    await userEvent.click(screen.getByRole('switch'))
    expect(screen.getByRole('switch')).not.toBeChecked()
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('Select', () => {
  const options = [
    { id: 'a', label: 'Alpha' },
    { id: 'b', label: 'Beta', leading: <span data-testid="dot" /> },
  ]

  it('opens a list, marks the current choice, and reports the picked one', async () => {
    const onChange = vi.fn()
    render(<Select aria-label="Letter" options={options} value="a" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /Alpha/ }))
    const list = await screen.findByRole('listbox')
    expect(screen.getByRole('option', { name: 'Alpha' })).toHaveAttribute('aria-selected', 'true')
    expect(list).toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: 'Beta' }))
    expect(onChange).toHaveBeenCalledWith('b')
  })

  it('cannot be opened when disabled, and has no axe violations', async () => {
    const { container } = render(<Select aria-label="Letter" options={options} value="a" onChange={vi.fn()} isDisabled />)
    expect(screen.getByRole('button', { name: /Alpha/ })).toBeDisabled()
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('NumberField', () => {
  it('commits a typed number on blur and does not clamp it', async () => {
    const onChange = vi.fn()
    render(<NumberField aria-label="Size" value={5} onChange={onChange} suffix="songs" />)
    const box = screen.getByRole('textbox', { name: 'Size' })
    await userEvent.clear(box)
    await userEvent.type(box, '99999')
    await userEvent.tab()
    expect(onChange).toHaveBeenLastCalledWith(99999)
    expect(screen.getByText('songs')).toBeInTheDocument()
  })

  it('marks itself invalid when told to', async () => {
    const { container } = render(<NumberField aria-label="Size" value={0} onChange={vi.fn()} isInvalid />)
    expect(screen.getByRole('textbox', { name: 'Size' })).toBeInvalid()
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('SegmentedControl', () => {
  it('is a radio group where one choice is always selected', async () => {
    const onChange = vi.fn()
    const { container } = render(<SegmentedControl aria-label="Theme" options={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} value="a" onChange={onChange} />)
    expect(screen.getByRole('radio', { name: 'A' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'B' }))
    expect(onChange).toHaveBeenCalledWith('b')
    await userEvent.click(screen.getByRole('radio', { name: 'A' }))
    expect(onChange).toHaveBeenCalledTimes(1) // pressing the selected one changes nothing
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('Tabs', () => {
  it('moves between tabs with the arrow keys and shows only the selected panel', async () => {
    const onSelect = vi.fn()
    function Host() {
      const [key, setKey] = useState('one')
      return (
        <Tabs selectedKey={key} onSelectionChange={(k) => (setKey(String(k)), onSelect(k))}>
          <TabList aria-label="Sections">
            <Tab id="one">One</Tab>
            <Tab id="two">Two</Tab>
          </TabList>
          <TabPanel id="one">first panel</TabPanel>
          <TabPanel id="two">second panel</TabPanel>
        </Tabs>
      )
    }
    const { container } = render(<Host />)
    expect(screen.getByText('first panel')).toBeInTheDocument()
    expect(screen.queryByText('second panel')).toBeNull()
    screen.getByRole('tab', { name: 'One' }).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onSelect).toHaveBeenCalledWith('two')
    expect(screen.getByText('second panel')).toBeInTheDocument()
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('ConfirmDialog', () => {
  function Host({ onConfirm }: { onConfirm: () => void }) {
    const [open, setOpen] = useState(true)
    return <ConfirmDialog isOpen={open} onOpenChange={setOpen} title="Leave Lab?" description="This cannot be undone." confirmLabel="Leave" tone="danger" onConfirm={onConfirm} />
  }

  it('is an alert dialog with Cancel focused, closes on Esc, and confirms only on the confirm button', async () => {
    const onConfirm = vi.fn()
    render(<Host onConfirm={onConfirm} />)
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave Lab?' })
    expect(dialog).toHaveTextContent('This cannot be undone.')
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus()
    expect(await axe(document.body)).toHaveNoViolations()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('calls onConfirm from the confirm button', async () => {
    const onConfirm = vi.fn()
    render(<Host onConfirm={onConfirm} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
    expect(onConfirm).toHaveBeenCalledOnce()
  })
})

describe('DisabledReason', () => {
  it('renders the children untouched without a reason', () => {
    render(
      <DisabledReason>
        <Button isDisabled>Do it</Button>
      </DisabledReason>,
    )
    expect(screen.queryByRole('group')).toBeNull()
    expect(screen.getByRole('button', { name: 'Do it' })).toBeDisabled()
  })

  it('wraps a disabled control in a focusable group named by the reason, with the reason as its tooltip', async () => {
    const { container } = render(
      <DisabledReason reason="Only DJs can do this">
        <Button isDisabled>Do it</Button>
      </DisabledReason>,
    )
    const group = screen.getByRole('group', { name: 'Only DJs can do this' })
    expect(group).toHaveAttribute('tabindex', '0')
    await userEvent.tab()
    expect(group).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Only DJs can do this')
    expect(await axe(container)).toHaveNoViolations()
  })
})
