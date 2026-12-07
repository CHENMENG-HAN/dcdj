import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'
import type { SearchResult } from '@/types.ts'
import { CommandPalette } from './CommandPalette.tsx'
import { createSearchCache } from './searchCache.ts'
import { SearchPage } from './SearchPage.tsx'
import { queuedKeys } from './trackKey.ts'

vi.mock('@/ui/Toast.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/Toast.tsx')>()),
  toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() },
}))

// See SearchPanel.test.tsx: React Aria's virtual focus under user-event in jsdom.
const swallowActNoise = (e: ErrorEvent) => /Should not already be working/.test(e.message) && e.preventDefault()
beforeAll(() => window.addEventListener('error', swallowActNoise))
afterAll(() => window.removeEventListener('error', swallowActNoise))

const results: SearchResult[] = [{ id: 'r1', title: 'Result 1', url: 'https://example.test/r1', durationMs: 1000, channel: 'Ch' }]
const host = () => ({ search: vi.fn(async () => results), cache: createSearchCache(), add: vi.fn(async () => undefined), queued: queuedKeys(null, []), blockedReason: null })

function Palette({ onChange }: { onChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(true)
  const [props] = useState(host)
  return (
    <>
      <button onClick={() => setOpen(true)}>open</button>
      <CommandPalette
        isOpen={open}
        onOpenChange={(o) => {
          setOpen(o)
          onChange?.(o)
        }}
        {...props}
      />
    </>
  )
}

describe('CommandPalette', () => {
  it('is a modal dialog named 搜尋歌曲 with the input focused', async () => {
    render(<Palette />)
    expect(await screen.findByRole('dialog', { name: '搜尋歌曲' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveFocus())
  })

  it('renders nothing while closed and starts empty each time it opens', async () => {
    const user = userEvent.setup()
    render(<Palette />)
    await user.type(await screen.findByRole('searchbox'), 'lofi')
    await user.keyboard('{Escape}{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await user.click(screen.getByRole('button', { name: 'open' }))
    expect(await screen.findByRole('searchbox')).toHaveValue('')
  })

  it('the first Escape clears the typed text and keeps the palette, the second closes it', async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(<Palette onChange={onChange} />)
    const input = await screen.findByRole('searchbox')
    await user.type(input, 'lofi')
    await user.keyboard('{Escape}')
    expect(input).toHaveValue('')
    expect(onChange).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(onChange).toHaveBeenCalledWith(false)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('has no axe violations', async () => {
    render(<Palette />)
    await screen.findByRole('dialog')
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('SearchPage', () => {
  it('shows the panel inline; Escape clears the input first, then lets go of it', async () => {
    const user = userEvent.setup()
    const ref = { current: null as HTMLInputElement | null }
    render(<SearchPage inputRef={ref} {...host()} />)
    const input = screen.getByRole('searchbox')
    await waitFor(() => expect(input).toHaveFocus())
    expect(ref.current).toBe(input)
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.type(input, 'lofi')
    await user.keyboard('{Escape}')
    expect(input).toHaveValue('')
    expect(input).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(input).not.toHaveFocus()
  })

  it('has no axe violations', async () => {
    const { container } = render(<SearchPage inputRef={{ current: null }} {...host()} />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
