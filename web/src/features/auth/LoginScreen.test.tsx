import { render, screen } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { describe, expect, it } from 'vitest'
import { LoginScreen } from './LoginScreen.tsx'

describe('LoginScreen', () => {
  it('shows the product name and a sign-in link', () => {
    render(<LoginScreen />)
    expect(screen.getByRole('heading', { name: 'dcdj' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '使用 Discord 登入' })).toHaveAttribute('href', '/auth/login')
  })

  it('passes the guild route as returnTo', () => {
    render(<LoginScreen returnTo="/g/111111111111111111" />)
    expect(screen.getByRole('link', { name: '使用 Discord 登入' })).toHaveAttribute(
      'href',
      '/auth/login?returnTo=%2Fg%2F111111111111111111',
    )
  })

  it.each([
    ['denied', '你取消了登入'],
    ['failed', '登入沒有完成'],
  ] as const)('explains a %s login', (notice, text) => {
    render(<LoginScreen notice={notice} />)
    expect(screen.getByRole('alert')).toHaveTextContent(text)
  })

  it.each([undefined, 'failed' as const])('has no axe violations (notice: %s)', async (notice) => {
    const { container } = render(<LoginScreen notice={notice} />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
