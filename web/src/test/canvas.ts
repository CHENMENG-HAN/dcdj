import { vi } from 'vitest'

/** One recorded call or assignment on the fake 2D context. */
export interface Recorded {
  name: string
  args: unknown[]
}

/** True when any number in the value (or inside nested arrays/objects one level deep) is NaN or infinite. */
export function hasBadNumber(value: unknown): boolean {
  if (typeof value === 'number') return !Number.isFinite(value)
  if (typeof value === 'string') return /NaN|Infinity|undefined/.test(value)
  if (Array.isArray(value)) return value.some(hasBadNumber)
  return false
}

/**
 * A stand-in for CanvasRenderingContext2D (jsdom has none): every method call and property assignment is recorded.
 * Gradients are objects whose `addColorStop` calls are recorded too; `createImageData` returns a real buffer.
 */
export function makeMockContext() {
  const calls: Recorded[] = []
  const state: Record<string, unknown> = {}
  const gradient = (kind: string, args: unknown[]) => {
    calls.push({ name: kind, args })
    return { addColorStop: (...a: unknown[]) => calls.push({ name: 'addColorStop', args: a }) }
  }
  const ctx = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop in state) return state[prop]
        if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return (...a: unknown[]) => gradient(prop, a)
        if (prop === 'createImageData') {
          return (w: number, h: number) => {
            calls.push({ name: prop, args: [w, h] })
            return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
          }
        }
        if (prop === 'createPattern') return (...a: unknown[]) => (calls.push({ name: prop, args: a }), {})
        if (prop === 'getImageData') return (x: number, y: number, w: number, h: number) => (calls.push({ name: prop, args: [x, y, w, h] }), { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) })
        return (...a: unknown[]) => void calls.push({ name: prop, args: a })
      },
      set(_t, prop: string, value) {
        state[prop] = value
        calls.push({ name: `=${prop}`, args: [value] })
        return true
      },
    },
  ) as unknown as CanvasRenderingContext2D
  return { ctx, calls, state }
}

/** Make every canvas in this test hand out one shared mock context; returns it. Restored by `vi.restoreAllMocks()`. */
export function mockCanvasContext() {
  const mock = makeMockContext()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => mock.ctx) as never)
  return mock
}
