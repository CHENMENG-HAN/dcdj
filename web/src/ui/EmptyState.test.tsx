import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { MusicNotesIcon } from '@phosphor-icons/react'
import { Button } from './Button.tsx'
import { EmptyState } from './EmptyState.tsx'

describe('EmptyState', () => {
  it('shows the sentence and a working action', async () => {
    const onPress = vi.fn()
    render(
      <EmptyState
        icon={<MusicNotesIcon />}
        title="佇列是空的"
        description="搜尋歌曲就能加進佇列。"
        action={<Button onPress={onPress}>搜尋歌曲</Button>}
      />,
    )
    expect(screen.getByText('佇列是空的')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '搜尋歌曲' }))
    expect(onPress).toHaveBeenCalled()
  })

  it('has no axe violations', async () => {
    const { container } = render(<EmptyState icon={<MusicNotesIcon />} title="佇列是空的" />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
