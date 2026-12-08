/** Reordering a list by position: shared by the queue and the playlist page (DESIGN.md "Shared interaction rules"). */

/** A copy of `items` with the item at `from` moved so it ends up at index `to` (both 0-based). */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = items.slice()
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  return next
}

export interface Move {
  /** 1-based position of the track in the upcoming queue before the move. */
  from: number
  /** 1-based position it ends up at: the track at `from` lands at `to`, the others shift by one. */
  to: number
}

/**
 * Where a drop lands, as the backend's move: React Aria reports a drop as "before" or "after" a
 * target row. The dragged row is taken out first, so the final index is the slot (the target index, one
 * more for "after") minus one when the dragged row sat above that slot. Returns null when the row would
 * end up where it already is (dropped on its own position, or right next to itself on either side), or
 * when an index is out of range.
 */
export function dropToMove(count: number, fromIndex: number, targetIndex: number, position: 'before' | 'after'): Move | null {
  if (!Number.isInteger(fromIndex) || !Number.isInteger(targetIndex)) return null
  if (fromIndex < 0 || fromIndex >= count || targetIndex < 0 || targetIndex >= count) return null
  const slot = position === 'before' ? targetIndex : targetIndex + 1
  const finalIndex = slot > fromIndex ? slot - 1 : slot
  return finalIndex === fromIndex ? null : { from: fromIndex + 1, to: finalIndex + 1 }
}

/** The move for Ctrl+Up / Ctrl+Down: one place up (-1) or down (+1), or null at the edge of the list. */
export function stepToMove(count: number, fromIndex: number, delta: -1 | 1): Move | null {
  const to = fromIndex + delta
  if (fromIndex < 0 || fromIndex >= count || to < 0 || to >= count) return null
  return { from: fromIndex + 1, to: to + 1 }
}
