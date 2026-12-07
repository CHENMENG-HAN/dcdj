import { useEffect, useState } from 'react'

/**
 * The server's clock (`Date.now() + offset`), re-read every `stepMs` while `active`: the quiz's deadlines are server
 * times, so a viewer whose clock is off still sees the same countdown as everybody else.
 */
export function useServerNow(offset: number, active: boolean, stepMs = 200): number {
  const [now, setNow] = useState(() => Date.now() + offset)
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now() + offset), stepMs)
    return () => clearInterval(id)
  }, [offset, active, stepMs])
  return now
}

/** Whole seconds left until `deadline` (never below 0). */
export const secondsLeft = (deadline: number, now: number): number => Math.max(0, Math.ceil((deadline - now) / 1000))
