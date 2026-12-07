import { useCallback, useEffect, useState } from 'react'
import { api as defaultApi, type Api } from '@/api/client.ts'
import type { Guild } from '@/types.ts'

export type GuildsStatus = 'loading' | 'ready' | 'error'

/** The servers the signed-in user shares with the bot. */
export function useGuilds(api: Pick<Api, 'guilds'> = defaultApi) {
  const [status, setStatus] = useState<GuildsStatus>('loading')
  const [guilds, setGuilds] = useState<Guild[]>([])
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    api.guilds().then(
      (list) => {
        if (cancelled) return
        setGuilds(list)
        setStatus('ready')
      },
      () => !cancelled && setStatus('error'),
    )
    return () => {
      cancelled = true
    }
  }, [api, attempt])

  const reload = useCallback(() => {
    setStatus('loading')
    setAttempt((n) => n + 1)
  }, [])

  return { status, guilds, reload }
}
