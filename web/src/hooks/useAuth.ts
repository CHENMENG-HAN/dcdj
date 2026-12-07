import { useCallback, useEffect, useState } from 'react'
import { api as defaultApi, ApiError, type Api, type Me } from '@/api/client.ts'

export type AuthStatus = 'loading' | 'authed' | 'anon' | 'error'

/** Who is signed in. The session lives in an httpOnly cookie, so the only way to know is to ask. */
export function useAuth(api: Pick<Api, 'me' | 'logout'> = defaultApi) {
  const [status, setStatus] = useState<AuthStatus>('loading')
  const [me, setMe] = useState<Me>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    api.me().then(
      (m) => {
        if (cancelled) return
        setMe(m)
        setStatus('authed')
      },
      (e: unknown) => {
        if (cancelled) return
        setMe(undefined)
        setStatus(e instanceof ApiError && e.status === 401 ? 'anon' : 'error')
      },
    )
    return () => {
      cancelled = true
    }
  }, [api, attempt])

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined) // even if the request fails, show the signed-out screen
    setMe(undefined)
    setStatus('anon')
  }, [api])

  const retry = useCallback(() => {
    setStatus('loading')
    setAttempt((n) => n + 1)
  }, [])

  return { status, me, logout, retry }
}
