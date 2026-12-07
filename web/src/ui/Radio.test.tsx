import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localeStore } from '@/lib/locale.ts'
import type { RadioStation } from '@/types.ts'
import { RadioCard } from './RadioCard.tsx'
import { RadioMenu } from './RadioMenu.tsx'
import { Requester } from './Requester.tsx'

const lofi: RadioStation = { id: 'lofi', name: { en: 'Lo-fi', 'zh-TW': 'Lo-fi' }, colors: ['#7c6f9b', '#d8a48f'], icon: 'Coffee', available: true }
const anime: RadioStation = { id: 'anime', name: { en: 'Anime', 'zh-TW': '動漫' }, colors: ['#ef4444', '#1e1b4b'], icon: 'Television', available: false }

beforeEach(() => localeStore.set('zh-TW'))

describe('RadioCard', () => {
  it('starts its station, and says it is playing with a press that turns it off', async () => {
    const onPress = vi.fn()
    const { rerender, container } = render(<RadioCard station={lofi} playing={false} onPress={onPress} />)
    await userEvent.click(screen.getByRole('button', { name: /^Lo-fi/ }))
    expect(onPress).toHaveBeenCalledOnce()
    expect(container.querySelector('[data-station="lofi"]')).not.toBeNull()
    rerender(<RadioCard station={lofi} playing onPress={onPress} />)
    expect(screen.getByRole('button', { name: /^Lo-fi/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('播放中')).toBeInTheDocument()
    expect(await axe(container)).toHaveNoViolations()
  })

  it('cannot start a station that is still preparing', async () => {
    const onPress = vi.fn()
    render(<RadioCard station={anime} playing={false} onPress={onPress} />)
    await userEvent.click(screen.getByRole('button', { name: /^動漫/ }))
    expect(onPress).not.toHaveBeenCalled()
    expect(screen.getByText('準備中')).toBeInTheDocument()
  })
})

describe('RadioMenu', () => {
  it('is a radio button while off, and picks a station from its menu', async () => {
    const onSelect = vi.fn()
    render(<RadioMenu stations={[lofi, anime]} stationId={null} disabled={false} onSelect={onSelect} />)
    await userEvent.click(screen.getByRole('button', { name: '選擇電台' }))
    const menu = screen.getByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: /動漫/ })).toHaveAttribute('aria-disabled', 'true')
    expect(within(menu).queryByText('關閉電台')).toBeNull()
    await userEvent.click(within(menu).getByRole('menuitem', { name: /Lo-fi/ }))
    expect(onSelect).toHaveBeenCalledWith('lofi')
    expect(await axe(document.body)).toHaveNoViolations()
  })

  it('is a capsule with the station while on, and turns the radio off', async () => {
    const onSelect = vi.fn()
    render(<RadioMenu stations={[lofi, anime]} stationId="lofi" disabled={false} onSelect={onSelect} />)
    const capsule = screen.getByRole('button', { name: '電台:Lo-fi' })
    expect(capsule).toHaveTextContent('Lo-fi')
    await userEvent.click(capsule)
    await userEvent.click(screen.getByRole('menuitemradio', { name: '關閉電台' }))
    expect(onSelect).toHaveBeenCalledWith(null)
  })

  it('explains why it is off for a non-DJ, and is hidden without stations', () => {
    const { rerender, container } = render(<RadioMenu stations={[lofi]} stationId={null} disabled={false} djLocked onSelect={vi.fn()} />)
    expect(screen.getByRole('group', { name: '只有 DJ 可以操作' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '選擇電台' })).toBeDisabled()
    rerender(<RadioMenu stations={[]} stationId={null} disabled={false} onSelect={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Requester', () => {
  it('gives the radio a radio icon and its station name', () => {
    const { container } = render(<Requester member={{ id: 'radio', name: 'Lo-fi' }} />)
    expect(screen.getByText('Lo-fi')).toBeInTheDocument()
    expect(container.querySelector('[data-radio]')).not.toBeNull()
  })
})
