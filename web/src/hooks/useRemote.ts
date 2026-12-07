import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '@/api/client.ts'

export interface Remote<T> {
  /** `not-found`: the server answered 404 (the thing is gone, or was never visible to the viewer). */
  status: 'loading' | 'ready' | 'error' | 'not-found'
  data?: T
  /** The server's own message for an `error`, when it sent one. */
  error?: string
  /** Back to the loading state, then the request again (an error state's retry). */
  reload: () => void
}

interface State<T> {
  key: string
  status: Remote<T>['status']
  data?: T
  error?: string
}

/**
 * One GET kept current while the page is open: the first request shows `loading`; after that the copy is refreshed
 * silently (no loading flash, a failure keeps what is on screen) when the window gets focus again and whenever
 * `refreshKey` changes to a new non-null value (e.g. the track playing changed). A different `key` starts over.
 * Answers that belong to an older request are dropped. For pages that have no stream: the home page, public playlists.
 */
export function useRemote<T>(load: (signal: AbortSignal) => Promise<T>, key: string, refreshKey: unknown = null): Remote<T> {
  const [stored, setStored] = useState<State<T>>({ key, status: 'loading' })
  const state: State<T> = stored.key === key ? stored : { key, status: 'loading' }
  const loadRef = useRef(load)
  const stateRef = useRef(state)
  const generation = useRef(0)
  const abort = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    loadRef.current = load
    stateRef.current = state
  })

  const cancel = useCallback(() => {
    generation.current++
    abort.current?.abort()
  }, [])

  const fetchNow = useCallback(
    (silent: boolean) => {
      const mine = ++generation.current
      abort.current?.abort()
      const ac = new AbortController()
      abort.current = ac
      loadRef
        .current(ac.signal)
        .then((data) => {
          if (mine === generation.current) setStored({ key, status: 'ready', data })
        })
        .catch((e: unknown) => {
          if (mine !== generation.current || ac.signal.aborted) return
          if (e instanceof ApiError && e.status === 404) setStored({ key, status: 'not-found' })
          // A failed silent refresh keeps what is on screen.
          else if (!silent || stateRef.current.status !== 'ready') setStored({ key, status: 'error', error: e instanceof ApiError ? e.message : undefined })
        })
    },
    [key],
  )

  useEffect(() => {
    fetchNow(false)
    return cancel
  }, [fetchNow, cancel])

  useEffect(() => {
    const onFocus = () => {
      if (stateRef.current.status === 'ready') fetchNow(true)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [fetchNow])

  const seenKey = useRef(refreshKey)
  useEffect(() => {
    if (seenKey.current === refreshKey) return
    seenKey.current = refreshKey
    if (refreshKey !== null && stateRef.current.status === 'ready') fetchNow(true)
  })

  const reload = useCallback(() => {
    setStored({ key, status: 'loading' })
    fetchNow(false)
  }, [key, fetchNow])
  return { status: state.status, data: state.data, error: state.error, reload }
}
