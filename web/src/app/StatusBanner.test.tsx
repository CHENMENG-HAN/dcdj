import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { StatusBanner } from './StatusBanner.tsx'

describe('StatusBanner', () => {
  it('shows nothing when everything is fine', () => {
    const { container } = render(<StatusBanner block={null} connection="connected" onRetry={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it.each([
    ['join-voice', '加入語音頻道才能控制播放'],
    ['other-channel', 'Bot 在另一個語音頻道,加入該頻道才能控制'],
  ] as const)('explains the %s block', (block, text) => {
    render(<StatusBanner block={block} connection="connected" onRetry={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent(text)
  })

  it('says it is reconnecting, with no action', () => {
    render(<StatusBanner block={null} connection="reconnecting" onRetry={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent('重新連線中…')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('offers a retry when offline, and prefers it over the permission hint', async () => {
    const onRetry = vi.fn()
    render(<StatusBanner block="disconnected" connection="offline" onRetry={onRetry} />)
    expect(screen.getByRole('status')).toHaveTextContent('無法連線')
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('explains an eviction by another tab, still with a retry', () => {
    render(<StatusBanner block="disconnected" connection="offline" offlineReason="replaced" onRetry={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent('已在其他分頁或裝置開啟')
    expect(screen.getByRole('button', { name: '重試' })).toBeInTheDocument()
  })
})
