import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, type HistoryPage } from '@/api/client.ts'
import { toast } from '@/ui/index.ts'
import type { HistoryItem, HistoryScope } from '@/types.ts'

export type HistoryLoader = (scope: HistoryScope, before?: string, signal?: AbortSignal) => Promise<HistoryPage>

interface State {
  /** The scope these items belong to: after a scope change the old items are not shown while the new ones load. */
  scope: HistoryScope | null
  status: 'loading' | 'ready' | 'error'
  error?: string
  items: HistoryItem[]
  nextBefore: string | null
  /** How many pages are in `items`: a refresh keeps the older pages' cursor when more than the first was loaded. */
  pages: number
}

const EMPTY: State = { scope: null, status: 'loading', items: [], nextBefore: null, pages: 0 }

/** Newer entries first; an entry that is already in the list (the page windows overlap after a refresh) is not repeated. */
const dedupe = (items: readonly HistoryItem[], skip: ReadonlySet<string>) => items.filter((i) => !skip.has(i.id))

/**
 * The history list of one scope: the first page, "load more" pages, and a silent refresh that puts new entries
 * on top (called when a track starts) without a loading flash or losing the pages already loaded.
 */
export function useHistory(load: HistoryLoader, scope: HistoryScope, refreshKey: string | null) {
  const [stored, setState] = useState<State>(EMPTY)
  const state = stored.scope === scope ? stored : EMPTY
  const [loadingMore, setLoadingMore] = useState(false)
  const loadRef = useRef(load)
  const stateRef = useRef(state)
  /** Bumps on every first-page fetch and on scope change: answers that belong to an older generation are dropped. */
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

  const fetchFirst = useCallback(
    (mode: 'initial' | 'silent') => {
      const silent = mode === 'silent'
      const mine = ++generation.current
      abort.current?.abort()
      const ac = new AbortController()
      abort.current = ac
      loadRef
        .current(scope, undefined, ac.signal)
        .then((page) => {
          if (mine !== generation.current) return
          setState((prev) => {
            if (!silent || prev.scope !== scope || prev.status !== 'ready') return { scope, status: 'ready', items: page.items, nextBefore: page.nextBefore, pages: 1 }
            const have = new Set(page.items.map((i) => i.id))
            return { ...prev, items: [...page.items, ...dedupe(prev.items, have)], nextBefore: prev.pages > 1 ? prev.nextBefore : page.nextBefore }
          })
        })
        .catch((e: unknown) => {
          if (mine !== generation.current || ac.signal.aborted || silent) return
          setState({ ...EMPTY, scope, status: 'error', error: e instanceof ApiError ? e.message : undefined })
        })
    },
    [scope],
  )

  useEffect(() => {
    fetchFirst('initial')
    return cancel
  }, [fetchFirst, cancel])

  const latestFetch = useRef(fetchFirst)
  const seenKey = useRef(refreshKey)
  useEffect(() => {
    latestFetch.current = fetchFirst
    if (seenKey.current === refreshKey) return
    seenKey.current = refreshKey
    if (refreshKey !== null) latestFetch.current('silent')
  })

  const loadMore = useCallback(async () => {
    const { nextBefore, status, scope: have } = stateRef.current
    if (have !== scope || status !== 'ready' || nextBefore === null) return
    const mine = generation.current
    setLoadingMore(true)
    try {
      const page = await loadRef.current(scope, nextBefore)
      if (mine !== generation.current) return
      setState((prev) => ({ ...prev, items: [...prev.items, ...dedupe(page.items, new Set(prev.items.map((i) => i.id)))], nextBefore: page.nextBefore, pages: prev.pages + 1 }))
    } catch (e) {
      if (mine === generation.current && e instanceof ApiError) toast.error(e.message)
    } finally {
      setLoadingMore(false)
    }
  }, [scope])

  return { ...state, loadingMore, loadMore, /** Back to the loading state, then the first page again (the error state's retry). */
    reload: () => {
      setState(EMPTY)
      fetchFirst('initial')
    }, }
}
