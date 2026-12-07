import { useEffect, useState } from 'react'

export type LoginNotice = 'denied' | 'failed'

/** `?login=denied|failed` is how the bot's OAuth callback reports a login that did not complete. */
export function parseLoginNotice(search: string): LoginNotice | undefined {
  const flag = new URLSearchParams(search).get('login')
  return flag === 'denied' || flag === 'failed' ? flag : undefined
}

/** The same URL without the `login` flag (other parameters and the hash stay). */
export function withoutLoginFlag(url: URL): string {
  const next = new URL(url)
  next.searchParams.delete('login')
  return `${next.pathname}${next.search}${next.hash}`
}

/** Reads the flag once, then removes it from the address bar so a reload does not repeat the message. */
export function useLoginNotice(): LoginNotice | undefined {
  const [notice] = useState(() => parseLoginNotice(window.location.search))
  useEffect(() => {
    const url = new URL(window.location.href)
    if (url.searchParams.has('login')) window.history.replaceState(null, '', withoutLoginFlag(url))
  }, [])
  return notice
}
