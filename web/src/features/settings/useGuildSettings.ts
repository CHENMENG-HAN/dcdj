import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, type Api, type GuildSettings, type GuildSettingsView } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { toast } from '@/ui/Toast.tsx'

export type GuildSettingsApi = Pick<Api, 'getSettings' | 'putSettings'>

type State = { status: 'loading' } | { status: 'error'; message?: string } | { status: 'ready'; view: GuildSettingsView }

/**
 * One server's settings. Each change is applied at once and saved on its own (no save bar); if the server refuses, that
 * setting goes back to what it was and the server's message is toasted. A 403 means the viewer cannot edit after all
 * (they lost Manage Server), so the page turns read-only. The host mounts it with `key={guildId}`, so a new server starts clean.
 */
export function useGuildSettings(guildId: string, api: GuildSettingsApi) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const latest = useRef<GuildSettingsView | null>(null)

  const show = useCallback((view: GuildSettingsView) => {
    latest.current = view
    setState({ status: 'ready', view })
  }, [])

  useEffect(() => {
    let cancelled = false
    api.getSettings(guildId).then(
      (view) => !cancelled && show(view),
      (e: unknown) => !cancelled && setState({ status: 'error', message: e instanceof ApiError ? e.message : undefined }),
    )
    return () => {
      cancelled = true
    }
  }, [api, guildId, attempt, show])

  /** Merge `patch` into the shown settings, leaving any other key (another save may be in flight) alone. */
  const apply = useCallback(
    (patch: Partial<GuildSettings>, extra?: Partial<GuildSettingsView>) => {
      const view = latest.current
      if (view) show({ ...view, ...extra, settings: { ...view.settings, ...patch } })
    },
    [show],
  )

  const update = useCallback(
    async (patch: Partial<GuildSettings>) => {
      const view = latest.current
      if (!view || !view.canEdit) return
      const keys = Object.keys(patch) as (keyof GuildSettings)[]
      const previous = Object.fromEntries(keys.map((k) => [k, view.settings[k]])) as Partial<GuildSettings>
      apply(patch)
      try {
        const { settings } = await api.putSettings(guildId, patch)
        // What the server stored wins, for these keys only.
        apply(Object.fromEntries(keys.map((k) => [k, settings[k]])) as Partial<GuildSettings>)
      } catch (e) {
        apply(previous, e instanceof ApiError && e.status === 403 ? { canEdit: false } : undefined)
        toast.error(e instanceof ApiError ? e.message : msg.errors.unexpected)
      }
    },
    [api, guildId, apply],
  )

  const retry = useCallback(() => {
    latest.current = null
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [])

  return { state, update, retry }
}
