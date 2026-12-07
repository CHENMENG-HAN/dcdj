export { addedMessage } from '@/lib/addedMessage.ts'

export interface AddSequenceOutcome<T> {
  /** Items added before the run ended, in order. */
  added: T[]
  /** The item whose add failed; everything after it was not attempted. */
  failed?: T
}

/**
 * Adds items one after another (the music server queues in call order, so this keeps the result
 * order). Stops at the first failure. `add` resolves true when the item was added, and never
 * rejects: the guild hook already turned failures into `undefined`.
 */
export async function addSequentially<T>(items: readonly T[], add: (item: T) => Promise<boolean>): Promise<AddSequenceOutcome<T>> {
  const added: T[] = []
  for (const item of items) {
    if (!(await add(item))) return { added, failed: item }
    added.push(item)
  }
  return { added }
}
