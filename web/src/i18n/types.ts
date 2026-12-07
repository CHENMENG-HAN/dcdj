import type { zh } from './zh-TW.ts'

/** String literals widen to `string`; function signatures stay exactly as written. */
type Widen<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => R
    : { -readonly [K in keyof T]: Widen<T[K]> }

/**
 * The shape every dictionary must have: derived from the zh-TW dictionary, so a missing or extra
 * key, or a changed function signature, is a compile error in the other dictionaries.
 */
export type Messages = Widen<typeof zh>
