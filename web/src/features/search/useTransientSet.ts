import { useCallback, useEffect, useRef, useState } from 'react'

const EMPTY: ReadonlySet<string> = new Set()

/** How long "已加入 ✓" stays on a row before the "佇列中" badge takes over. */
export const ADDED_MARK_MS = 3000

/** A set of ids that each drop out by themselves `ms` after being marked (marking again restarts the clock). */
export function useTransientSet(ms = ADDED_MARK_MS) {
  const [ids, setIds] = useState<ReadonlySet<string>>(EMPTY)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const mark = useCallback(
    (id: string) => {
      clearTimeout(timers.current.get(id))
      setIds((prev) => new Set(prev).add(id))
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id)
          setIds((prev) => {
            const next = new Set(prev)
            next.delete(id)
            return next
          })
        }, ms),
      )
    },
    [ms],
  )

  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const t of pending.values()) clearTimeout(t)
      pending.clear()
    }
  }, [])

  return { ids, mark }
}
