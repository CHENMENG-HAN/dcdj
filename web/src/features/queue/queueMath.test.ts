import { describe, expect, it } from 'vitest'
import { track } from '@/test/fixtures.ts'
import { classifyIncoming, dropToMove, findRemovePosition, moveItem, queueMeta, remainingMs, rowKeys, sameOrder, stepToMove, totalDurationMs, totalMinutes } from './queueMath.ts'

describe('findRemovePosition', () => {
  const queue = [track(1), track(2), track(3)]

  it('returns the 1-based position of the track', () => {
    expect(findRemovePosition(queue, 't1', 0)).toBe(1)
    expect(findRemovePosition(queue, 't3', 2)).toBe(3)
  })

  it('follows a track that moved since the press', () => {
    // t3 was at index 2 when pressed; the first track finished and everything shifted up.
    expect(findRemovePosition([track(2), track(3)], 't3', 2)).toBe(2)
    // ...or a track was queued in front of it.
    expect(findRemovePosition([track(9), ...queue], 't2', 1)).toBe(3)
  })

  it('returns null when the track is gone', () => {
    expect(findRemovePosition([track(1), track(3)], 't2', 1)).toBeNull()
    expect(findRemovePosition([], 't1', 0)).toBeNull()
  })

  it('picks the duplicate nearest to where it was pressed', () => {
    const dupes = [track(5), track(1), track(5), track(2), track(5)]
    expect(findRemovePosition(dupes, 't5', 0)).toBe(1)
    expect(findRemovePosition(dupes, 't5', 2)).toBe(3)
    expect(findRemovePosition(dupes, 't5', 4)).toBe(5)
    // the second copy moved up by one after a removal in front of it
    expect(findRemovePosition([track(5), track(1), track(5)], 't5', 3)).toBe(3)
  })

  it('prefers the earlier duplicate on a tie', () => {
    expect(findRemovePosition([track(5), track(1), track(5)], 't5', 1)).toBe(1)
  })
})

describe('durations', () => {
  it('sums upcoming durations, counting unknown ones as 0', () => {
    expect(totalDurationMs([track(1, { durationMs: 60_000 }), track(2, { durationMs: 0 }), track(3, { durationMs: 90_000 })])).toBe(150_000)
    expect(totalDurationMs([])).toBe(0)
  })

  it('rounds to whole minutes, at least 1 when there is anything', () => {
    expect(totalMinutes(0)).toBe(0)
    expect(totalMinutes(20_000)).toBe(1)
    expect(totalMinutes(150_000)).toBe(3)
    expect(totalMinutes(11 * 60_000)).toBe(11)
  })

  it('computes the time left in the current track', () => {
    expect(remainingMs(231_000, 42_000)).toBe(189_000)
    expect(remainingMs(231_000, 300_000)).toBe(0)
    expect(remainingMs(0, 42_000)).toBeNull()
  })
})

describe('queueMeta', () => {
  it('summarises count and minutes, and is null for an empty queue', () => {
    expect(queueMeta([])).toBeNull()
    expect(queueMeta([track(1, { durationMs: 150_000 }), track(2, { durationMs: 90_000 })])).toBe('接下來 2 首 · 共 4 分鐘')
    expect(queueMeta([track(1, { durationMs: 0 })])).toBe('接下來 1 首')
  })
})

describe('rowKeys', () => {
  it('is the track id, so a row keeps its key when the list is reordered', () => {
    expect(rowKeys([track(1), track(2), track(3)])).toEqual(['t1', 't2', 't3'])
    expect(rowKeys([track(3), track(1), track(2)])).toEqual(['t3', 't1', 't2'])
  })

  it('keeps duplicates of one song distinct', () => {
    const keys = rowKeys([track(5), track(1), track(5), track(5)])
    expect(new Set(keys).size).toBe(4)
    expect(keys[0]).toBe('t5')
  })
})

describe('sameOrder', () => {
  it('compares ids in order, not identity', () => {
    expect(sameOrder([track(1), track(2)], [track(1), track(2)])).toBe(true)
    expect(sameOrder([track(1), track(2)], [track(2), track(1)])).toBe(false)
    expect(sameOrder([track(1)], [track(1), track(2)])).toBe(false)
    expect(sameOrder([], [])).toBe(true)
  })
})

describe('moveItem', () => {
  it('moves one item and leaves the input alone', () => {
    const list = ['a', 'b', 'c', 'd']
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveItem(list, 3, 1)).toEqual(['a', 'd', 'b', 'c'])
    expect(moveItem(list, 1, 1)).toEqual(list)
    expect(list).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('dropToMove', () => {
  // Five rows, 0-based indexes 0..4; the result is the backend's 1-based {from, to}.
  it('moving down and dropping after a row puts it right below that row', () => {
    expect(dropToMove(5, 0, 2, 'after')).toEqual({ from: 1, to: 3 })
    expect(dropToMove(5, 1, 3, 'after')).toEqual({ from: 2, to: 4 })
  })

  it('moving down and dropping before a row puts it right above that row', () => {
    expect(dropToMove(5, 0, 3, 'before')).toEqual({ from: 1, to: 3 })
    expect(dropToMove(5, 1, 4, 'before')).toEqual({ from: 2, to: 4 })
  })

  it('moving up and dropping before a row takes the place of that row', () => {
    expect(dropToMove(5, 3, 1, 'before')).toEqual({ from: 4, to: 2 })
    expect(dropToMove(5, 2, 0, 'before')).toEqual({ from: 3, to: 1 })
  })

  it('moving up and dropping after a row puts it right below that row', () => {
    expect(dropToMove(5, 4, 1, 'after')).toEqual({ from: 5, to: 3 })
    expect(dropToMove(5, 3, 0, 'after')).toEqual({ from: 4, to: 2 })
  })

  it('is null when the row would not move: on itself, or next to itself on either side', () => {
    expect(dropToMove(5, 2, 2, 'before')).toBeNull()
    expect(dropToMove(5, 2, 2, 'after')).toBeNull()
    expect(dropToMove(5, 2, 1, 'after')).toBeNull() // just below the row above = where it is
    expect(dropToMove(5, 2, 3, 'before')).toBeNull() // just above the row below = where it is
  })

  it('handles the first and the last row', () => {
    expect(dropToMove(5, 0, 4, 'after')).toEqual({ from: 1, to: 5 }) // first to the very end
    expect(dropToMove(5, 4, 0, 'before')).toEqual({ from: 5, to: 1 }) // last to the very top
    expect(dropToMove(5, 0, 0, 'before')).toBeNull()
    expect(dropToMove(5, 4, 4, 'after')).toBeNull()
    expect(dropToMove(5, 4, 3, 'after')).toBeNull()
    expect(dropToMove(5, 0, 1, 'before')).toBeNull()
  })

  it('swaps neighbours', () => {
    expect(dropToMove(5, 1, 2, 'after')).toEqual({ from: 2, to: 3 })
    expect(dropToMove(5, 2, 1, 'before')).toEqual({ from: 3, to: 2 })
  })

  it('agrees with moveItem for every drop', () => {
    const ids = ['a', 'b', 'c', 'd', 'e']
    for (let from = 0; from < 5; from++) {
      for (let target = 0; target < 5; target++) {
        for (const pos of ['before', 'after'] as const) {
          const move = dropToMove(5, from, target, pos)
          const after = move ? moveItem(ids, move.from - 1, move.to - 1) : ids
          // The dragged row must sit right before (or after) the target row in the result.
          const dragged = ids[from]!
          const at = after.indexOf(dragged)
          if (target === from) continue
          const neighbour = after.indexOf(ids[target]!)
          expect(at).toBe(pos === 'before' ? neighbour - 1 : neighbour + 1)
        }
      }
    }
  })

  it('is null for out-of-range indexes', () => {
    expect(dropToMove(3, -1, 1, 'after')).toBeNull()
    expect(dropToMove(3, 0, 3, 'after')).toBeNull()
    expect(dropToMove(3, 5, 0, 'before')).toBeNull()
    expect(dropToMove(0, 0, 0, 'before')).toBeNull()
  })
})

describe('stepToMove', () => {
  it('moves one place and stops at the edges', () => {
    expect(stepToMove(3, 1, -1)).toEqual({ from: 2, to: 1 })
    expect(stepToMove(3, 1, 1)).toEqual({ from: 2, to: 3 })
    expect(stepToMove(3, 0, -1)).toBeNull()
    expect(stepToMove(3, 2, 1)).toBeNull()
    expect(stepToMove(1, 0, 1)).toBeNull()
    expect(stepToMove(3, -1, 1)).toBeNull()
  })
})

describe('classifyIncoming', () => {
  const [a, b, c, d] = [track(1), track(2), track(3), track(4)]
  const base = [a, b, c, d]
  const afterOne = [b, a, c, d]
  const afterTwo = [b, c, a, d]

  it('ignores a queue that is still the base (same tracks, even as a new array)', () => {
    expect(classifyIncoming(base, [afterOne], [...base])).toEqual({ kind: 'unchanged' })
  })

  it('recognises the echo of the only move', () => {
    expect(classifyIncoming(base, [afterOne], [b, a, c, d])).toEqual({ kind: 'echo', rest: [] })
  })

  it('recognises the echo of an earlier move while later ones are still in flight', () => {
    expect(classifyIncoming(base, [afterOne, afterTwo], [b, a, c, d])).toEqual({ kind: 'echo', rest: [afterTwo] })
    expect(classifyIncoming(base, [afterOne, afterTwo], [b, c, a, d])).toEqual({ kind: 'echo', rest: [] })
  })

  it('is foreign when the server reports something we did not do', () => {
    expect(classifyIncoming(base, [afterOne], [a, b, c])).toEqual({ kind: 'foreign' }) // a track ended
    expect(classifyIncoming(base, [afterOne], [d, c, b, a])).toEqual({ kind: 'foreign' }) // someone reordered
    expect(classifyIncoming(base, [], [b, a, c, d])).toEqual({ kind: 'foreign' })
  })
})
