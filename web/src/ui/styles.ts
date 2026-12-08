/**
 * Shared class strings. The focus ring is DESIGN.md "Accessibility": 2px --accent-text, offset 2px,
 * keyboard only (React Aria sets data-focus-visible for keyboard focus and not for mouse clicks).
 *
 * `outline-solid` is required: Tailwind 4's `outline-hidden` sets `--tw-outline-style: none`, and
 * `outline-2` reads that variable, so without it the ring has a width and color but no line.
 */
export const focusRing =
  'outline-hidden data-focus-visible:outline-solid data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-focus-visible:outline-accent-text'

/** For elements that sit flush against a clipping edge (menu items, rows). */
export const focusRingInset =
  'outline-hidden data-focus-visible:outline-solid data-focus-visible:outline-2 data-focus-visible:-outline-offset-2 data-focus-visible:outline-accent-text'
