import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { parseLoginNotice, useLoginNotice, withoutLoginFlag } from './loginNotice.ts'

function Probe() {
  return <p>{useLoginNotice() ?? 'none'}</p>
}

afterEach(() => window.history.replaceState(null, '', '/'))

describe('login flag', () => {
  it('recognises only the two flags the bot sends', () => {
    expect(parseLoginNotice('?login=denied')).toBe('denied')
    expect(parseLoginNotice('?login=failed')).toBe('failed')
    expect(parseLoginNotice('?login=other')).toBeUndefined()
    expect(parseLoginNotice('')).toBeUndefined()
  })

  it('strips the flag and keeps everything else', () => {
    expect(withoutLoginFlag(new URL('http://x.test/g/1?login=denied&a=1#h'))).toBe('/g/1?a=1#h')
    expect(withoutLoginFlag(new URL('http://x.test/?login=failed'))).toBe('/')
  })

  it('shows the notice once, then removes the flag from the address bar', () => {
    window.history.replaceState(null, '', '/?login=denied')
    render(<Probe />)
    expect(screen.getByText('denied')).toBeInTheDocument()
    expect(window.location.search).toBe('')
  })
})
