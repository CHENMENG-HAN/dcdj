import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { Button } from './Button.tsx'
import { TrackList, TrackRow } from './TrackRow.tsx'

const LONG = 'A very long track title that will not fit on a single line in a narrow queue'

function setup(onAction = vi.fn()) {
  const view = render(
    <TrackList aria-label="Queue">
      <TrackRow
        id="1"
        title={LONG}
        subtitle="Some Channel"
        durationMs={231_000}
        onAction={onAction}
        trailing={<Button size="sm">Remove</Button>}
      />
      <TrackRow id="2" title="No duration" />
    </TrackList>,
  )
  return { ...view, onAction }
}

describe('TrackRow', () => {
  it('shows title, subtitle and duration, with the full title in a title attribute', () => {
    setup()
    expect(screen.getByTitle(LONG).className).toContain('truncate')
    expect(screen.getAllByText(LONG)).toHaveLength(1)
    expect(screen.getByText('Some Channel')).toBeInTheDocument()
    expect(screen.getByText('3:51')).toBeInTheDocument()
    expect(screen.getByText('--:--')).toBeInTheDocument()
  })

  it('runs onAction when the row is activated', async () => {
    const { onAction } = setup()
    await userEvent.click(screen.getAllByRole('row')[0]!)
    expect(onAction).toHaveBeenCalledTimes(1)
  })

  it('keeps trailing actions clickable', async () => {
    const { onAction } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onAction).not.toHaveBeenCalled()
  })

  it('has no axe violations', async () => {
    const { container } = setup()
    expect(await axe(container)).toHaveNoViolations()
  })
})
