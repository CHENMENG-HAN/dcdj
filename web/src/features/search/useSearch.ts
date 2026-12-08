import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import type { SearchResult } from '@/types.ts'
import { normalizeQuery, type SearchCache } from './searchCache.ts'
import { detectUrl } from '@/lib/urlDetect.ts'

/** How long typing must pause before a search is sent (Enter sends at once). */
export const DEBOUNCE_MS = 400
export const MIN_QUERY_LENGTH = 2
/** Used when a 429 carries no Retry-After. */
const DEFAULT_WAIT_SEC = 10

export type SearchState =
  | { status: 'idle' }
  | { status: 'loading'; query: string }
  | { status: 'ready'; query: string; results: SearchResult[] }
  | { status: 'error'; query: string; message: string }
  /** The server said to wait; `until` is when (Date.now() scale). The search resumes by itself. */
  | { status: 'rate-limited'; query: string; until: number }

const IDLE: SearchState = { status: 'idle' }

/** Worth sending to the server: long enough, and not a link (links are added, not searched). */
export function isSearchable(text: string): boolean {
  const q = text.trim()
  return q.length >= MIN_QUERY_LENGTH && detectUrl(q) === null
}

export interface UseSearchOptions {
  /** Rejects with ApiError, or with an AbortError once `signal` aborts. */
  search: (query: string, signal: AbortSignal) => Promise<SearchResult[]>
  cache: SearchCache
  /** Results for this query arrived (fresh or cached). */
  onResults?: (query: string) => void
}

/**
 * The search input's brain (DESIGN.md "Search and command palette"): debounce, one request at a time (a new one
 * aborts the old), a 5 minute cache, and a countdown when the server answers 429.
 */
export function useSearch({ search, cache, onResults }: UseSearchOptions) {
  const [text, setTextState] = useState('')
  const [state, setState] = useState<SearchState>(IDLE)
  /** Ticks once a second while rate limited, so the countdown re-renders. */
  const [clock, setClock] = useState(() => Date.now())

  const latest = useRef({ search, onResults })
  useEffect(() => {
    latest.current = { search, onResults }
  })
  const textRef = useRef('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const controller = useRef<AbortController | null>(null)
  /** Bumped whenever a request starts or is cancelled, so a late answer can tell it is stale. */
  const seq = useRef(0)
  /** The normalised query being fetched right now, so Enter does not restart an identical request. */
  const inflight = useRef<string | null>(null)
  const limitedUntil = useRef(0)

  const cancel = useCallback(() => {
    clearTimeout(timer.current)
    controller.current?.abort()
    controller.current = null
    inflight.current = null
    seq.current++
  }, [])

  const run = useCallback(
    (raw: string) => {
      clearTimeout(timer.current)
      const q = raw.trim()
      if (!isSearchable(q)) {
        cancel()
        setState(IDLE)
        return
      }
      const cached = cache.get(q)
      if (cached) {
        cancel()
        setState({ status: 'ready', query: q, results: cached })
        latest.current.onResults?.(q)
        return
      }
      if (limitedUntil.current > Date.now()) {
        cancel()
        setClock(Date.now())
        setState({ status: 'rate-limited', query: q, until: limitedUntil.current })
        return
      }

      controller.current?.abort()
      const mine = new AbortController()
      controller.current = mine
      const id = ++seq.current
      inflight.current = normalizeQuery(q)
      setState({ status: 'loading', query: q })
      latest.current.search(q, mine.signal).then(
        (results) => {
          if (id !== seq.current) return
          inflight.current = null
          cache.set(q, results)
          setState({ status: 'ready', query: q, results })
          latest.current.onResults?.(q)
        },
        (e: unknown) => {
          // A cancelled or superseded request is not an error the user should see.
          if (id !== seq.current || mine.signal.aborted || (e instanceof Error && e.name === 'AbortError')) return
          inflight.current = null
          if (e instanceof ApiError && e.status === 429) {
            limitedUntil.current = Date.now() + (e.retryAfterSec ?? DEFAULT_WAIT_SEC) * 1000
            setClock(Date.now())
            setState({ status: 'rate-limited', query: q, until: limitedUntil.current })
            return
          }
          setState({ status: 'error', query: q, message: e instanceof ApiError ? e.message : msg.state.errorDescription })
        },
      )
    },
    [cache, cancel],
  )

  /** `defer` updates the text without scheduling a search: used while an IME is composing. */
  const setText = useCallback(
    (next: string, options?: { defer?: boolean }) => {
      textRef.current = next
      setTextState(next)
      clearTimeout(timer.current)
      if (options?.defer) return
      if (!isSearchable(next)) {
        cancel()
        setState(IDLE)
      } else if (cache.get(next)) run(next)
      else timer.current = setTimeout(() => run(textRef.current), DEBOUNCE_MS)
    },
    [cache, cancel, run],
  )

  /** Search now (Enter, retry, a recent search). With `override`, the input takes that text first. */
  const submit = useCallback(
    (override?: string) => {
      if (override !== undefined) {
        textRef.current = override
        setTextState(override)
      }
      clearTimeout(timer.current)
      if (inflight.current !== null && inflight.current === normalizeQuery(textRef.current)) return
      run(textRef.current)
    },
    [run],
  )

  // 429: count down, then carry on with whatever is in the input.
  useEffect(() => {
    if (state.status !== 'rate-limited') return
    const { until } = state
    const id = setInterval(() => {
      if (until - Date.now() > 0) {
        setClock(Date.now())
        return
      }
      clearInterval(id)
      limitedUntil.current = 0
      run(textRef.current)
    }, 1000)
    return () => clearInterval(id)
  }, [state, run])

  useEffect(() => cancel, [cancel])

  /** The input holds a query that the results on screen are not for (a search is pending). */
  const stale = useMemo(() => {
    if (!isSearchable(text)) return false
    return state.status === 'idle' || normalizeQuery(text) !== normalizeQuery(state.query)
  }, [text, state])

  const secondsLeft = state.status === 'rate-limited' ? Math.max(1, Math.ceil((state.until - clock) / 1000)) : 0

  return { text, setText, state, secondsLeft, stale, submit }
}
