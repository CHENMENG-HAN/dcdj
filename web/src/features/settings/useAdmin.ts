import { useCallback, useEffect, useState } from 'react'
import { ApiError, type AdminDefaults, type AdminLimits, type AdminView, type Api } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { toast } from '@/ui/Toast.tsx'

export type AdminApi = Pick<Api, 'admin' | 'putAdminSettings' | 'adminStop' | 'adminLeave'>

type State = { status: 'loading' } | { status: 'error'; message?: string } | { status: 'ready'; view: AdminView }

const failure = (e: unknown) => toast.error(e instanceof ApiError ? e.message : msg.errors.unexpected)

/** The owner's view of the whole bot: versions, limits, defaults and every server it is in. */
export function useAdmin(api: AdminApi) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    api.admin().then(
      (view) => !cancelled && setState({ status: 'ready', view }),
      (e: unknown) => !cancelled && setState({ status: 'error', message: e instanceof ApiError ? e.message : undefined }),
    )
    return () => {
      cancelled = true
    }
  }, [api, attempt])

  /** Fetches the view again without the loading state (after stop and leave), so the page does not flash. */
  const refresh = useCallback(async () => {
    try {
      const view = await api.admin()
      setState({ status: 'ready', view })
    } catch (e) {
      failure(e)
    }
  }, [api])

  /** Saves limits and defaults. Resolves true when stored (the shown values become what the server returned). */
  const save = useCallback(
    async (body: { limits?: Partial<AdminLimits>; defaults?: Partial<AdminDefaults> }): Promise<boolean> => {
      try {
        const stored = await api.putAdminSettings(body)
        setState((s) => (s.status === 'ready' ? { status: 'ready', view: { ...s.view, limits: stored.limits, defaults: stored.defaults } } : s))
        return true
      } catch (e) {
        failure(e)
        return false
      }
    },
    [api],
  )

  const stop = useCallback(
    async (guildId: string): Promise<boolean> => {
      try {
        await api.adminStop(guildId)
        await refresh()
        return true
      } catch (e) {
        failure(e)
        return false
      }
    },
    [api, refresh],
  )

  const leave = useCallback(
    async (guildId: string): Promise<boolean> => {
      try {
        await api.adminLeave(guildId)
        await refresh()
        return true
      } catch (e) {
        failure(e)
        return false
      }
    },
    [api, refresh],
  )

  const retry = useCallback(() => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [])

  return { state, save, stop, leave, retry }
}
