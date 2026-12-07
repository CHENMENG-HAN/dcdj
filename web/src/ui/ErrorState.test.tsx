import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { ErrorState } from './ErrorState.tsx'

describe('ErrorState', () => {
  it('announces the error and offers a retry', async () => {
    const onRetry = vi.fn()
    render(<ErrorState title="無法連線" description="請檢查網路後重試。" onRetry={onRetry} />)
    expect(screen.getByRole('alert')).toHaveTextContent('無法連線')
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('omits the retry button without a handler', () => {
    render(<ErrorState />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('has no axe violations', async () => {
    const { container } = render(<ErrorState onRetry={() => {}} />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
