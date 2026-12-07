import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { SHORTCUTS } from '@/lib/shortcuts.ts'
import { HelpPanel } from './HelpPanel.tsx'

describe('HelpPanel', () => {
  it('lists every shortcut from the table, grouped', () => {
    render(<HelpPanel isOpen onOpenChange={() => {}} />)
    const dialog = screen.getByRole('dialog', { name: '快捷鍵' })
    expect(within(dialog).getByText('播放')).toBeInTheDocument()
    expect(within(dialog).getByText('佇列')).toBeInTheDocument()
    expect(within(dialog).getByText('檢視')).toBeInTheDocument()
    for (const s of SHORTCUTS) expect(within(dialog).getByText(s.label)).toBeInTheDocument()
  })

  it('lists the search and navigation shortcuts in the view group', () => {
    render(<HelpPanel isOpen onOpenChange={() => {}} />)
    const dialog = screen.getByRole('dialog', { name: '快捷鍵' })
    for (const keys of ['/', 'Ctrl+K', 'G O', 'G Q', 'G S', 'G H', 'G P', 'G C']) expect(within(dialog).getByText(keys)).toBeInTheDocument()
    const view = within(dialog).getByRole('heading', { name: '檢視' }).closest('section')!
    expect(within(view).getByText('前往首頁')).toBeInTheDocument()
    expect(within(view).getByText('前往搜尋頁')).toBeInTheDocument()
    expect(within(view).getByText('前往歌單頁')).toBeInTheDocument()
    expect(within(view).getByText('前往排行榜')).toBeInTheDocument()
  })

  it('lists Alt+Enter (play next from search) in the queue group', () => {
    render(<HelpPanel isOpen onOpenChange={() => {}} />)
    const queue = within(screen.getByRole('dialog', { name: '快捷鍵' })).getByRole('heading', { name: '佇列' }).closest('section')!
    expect(within(queue).getByText('Alt+↵')).toBeInTheDocument()
    expect(within(queue).getByText('Alt+Shift+↵')).toBeInTheDocument()
  })

  it('closes with Escape and with the close button', async () => {
    const onOpenChange = vi.fn()
    render(<HelpPanel isOpen onOpenChange={onOpenChange} />)
    await userEvent.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
    await userEvent.click(screen.getByRole('button', { name: '關閉' }))
    expect(onOpenChange).toHaveBeenCalledTimes(2)
  })

  it('has no axe violations', async () => {
    render(<HelpPanel isOpen onOpenChange={() => {}} />)
    expect(await axe(document.body)).toHaveNoViolations()
  })
})
