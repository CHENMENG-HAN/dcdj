import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { showToast, ToastRegion, toastQueue } from './Toast.tsx'

afterEach(() => act(() => toastQueue.clear()))

describe('Toast', () => {
  it('shows a message and closes it with the close button', async () => {
    render(<ToastRegion />)
    act(() => void showToast({ message: '已加入佇列', tone: 'success' }))
    expect(await screen.findByText('已加入佇列')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '關閉通知' }))
    expect(screen.queryByText('已加入佇列')).toBeNull()
  })

  it('shows at most 3 toasts at once', () => {
    render(<ToastRegion />)
    act(() => {
      for (let i = 1; i <= 5; i++) showToast({ message: `Toast ${i}` })
    })
    expect(screen.getAllByText(/^Toast \d$/)).toHaveLength(3)
    expect(toastQueue.visibleToasts).toHaveLength(3)
  })

  it('shows an action button that runs the action and closes the toast', async () => {
    const onAction = vi.fn()
    render(<ToastRegion />)
    act(() => void showToast({ message: '已清空 3 首', tone: 'success', action: { label: '復原', onAction } }))
    await userEvent.click(await screen.findByRole('button', { name: '復原' }))
    expect(onAction).toHaveBeenCalledOnce()
    expect(screen.queryByText('已清空 3 首')).toBeNull()
  })

  it('reaches the action with the keyboard: Tab to it, Enter presses it', async () => {
    const onAction = vi.fn()
    render(<ToastRegion />)
    act(() => void showToast({ message: '已清空 3 首', action: { label: '復原', onAction } }))
    const button = await screen.findByRole('button', { name: '復原' })
    for (let i = 0; i < 4 && document.activeElement !== button; i++) await userEvent.tab()
    expect(button).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(onAction).toHaveBeenCalledOnce()
  })

  it('has no action button when none is given', async () => {
    render(<ToastRegion />)
    act(() => void showToast({ message: '已加入' }))
    await screen.findByText('已加入')
    expect(screen.getAllByRole('button')).toHaveLength(1) // the close button
  })

  it('does not time out while the action button has focus, and does once focus leaves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<ToastRegion />)
      act(() => void showToast({ message: '已清空 3 首', action: { label: '復原', onAction: () => {} } }, 1000))
      const button = await screen.findByRole('button', { name: '復原' })
      act(() => button.focus())
      await act(async () => void vi.advanceTimersByTime(3000))
      expect(screen.getByText('已清空 3 首')).toBeInTheDocument()
      act(() => button.blur())
      await act(async () => void vi.advanceTimersByTime(3000))
      expect(screen.queryByText('已清空 3 首')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('has no axe violations', async () => {
    const { container } = render(<ToastRegion />)
    act(() => void showToast({ message: '無法播放', tone: 'error' }))
    await screen.findByText('無法播放')
    expect(await axe(container)).toHaveNoViolations()
  })
})
