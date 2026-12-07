import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { guild } from '@/test/fixtures.ts'
import { GuildPicker } from './GuildPicker.tsx'
import { GuildSwitcher } from './GuildSwitcher.tsx'

const guilds = [guild(1, { nowPlaying: 'Song A' }), guild(2, { name: '實驗室' })]

describe('GuildPicker', () => {
  it('lists each server with what is playing', () => {
    render(<GuildPicker guilds={guilds} onOpen={() => {}} />)
    expect(screen.getByRole('heading', { name: '選擇伺服器' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Guild 1/ })).toHaveAttribute('href', '/g/111111111111111111')
    expect(screen.getByText('正在播放:Song A')).toBeInTheDocument()
    expect(screen.getByText('目前沒有播放')).toBeInTheDocument()
  })

  it('opens a server when its card is pressed', async () => {
    const onOpen = vi.fn()
    render(<GuildPicker guilds={guilds} onOpen={onOpen} />)
    await userEvent.click(screen.getByRole('link', { name: /實驗室/ }))
    expect(onOpen).toHaveBeenCalledWith('222222222222222222')
  })

  it('shows an empty state without servers', () => {
    render(<GuildPicker guilds={[]} onOpen={() => {}} />)
    expect(screen.getByText('找不到可用的伺服器')).toBeInTheDocument()
  })

  it('has no axe violations', async () => {
    const { container } = render(<GuildPicker guilds={guilds} onOpen={() => {}} />)
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('GuildSwitcher', () => {
  it('shows the current server and checks it in the menu', async () => {
    render(<GuildSwitcher guilds={guilds} current={guilds[1]} onSelect={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /實驗室/ }))
    expect(screen.getByRole('menuitemradio', { name: '實驗室' })).toBeChecked()
    expect(screen.getByRole('menuitemradio', { name: 'Guild 1' })).not.toBeChecked()
  })

  it('selects another server', async () => {
    const onSelect = vi.fn()
    render(<GuildSwitcher guilds={guilds} current={guilds[1]} onSelect={onSelect} />)
    await userEvent.click(screen.getByRole('button', { name: /實驗室/ }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Guild 1' }))
    expect(onSelect).toHaveBeenCalledWith('111111111111111111')
  })

  it('has no axe violations when open', async () => {
    render(<GuildSwitcher guilds={guilds} current={guilds[0]} onSelect={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /Guild 1/ }))
    expect(await axe(document.body)).toHaveNoViolations()
  })
})
