import type { CoverPalette } from '@/hooks/useCoverPalette.ts'

/** Frosted glass card of the quiz theater (DESIGN.md "Music quiz"): translucent surface over the animated backdrop. */
export const GLASS_CARD = 'rounded-lg border border-border bg-surface-1/70 backdrop-blur-lg'

/** Frosted pill for header buttons and chips. */
export const GLASS_PILL = 'rounded-full border border-border-strong bg-surface-1/70 backdrop-blur-lg data-hovered:bg-surface-2/85'

/** The backdrop while setting up, waiting and guessing: the brand purple, low and soft. */
export const BRAND_PALETTE: CoverPalette = {
  colors: [
    [109, 74, 255],
    [64, 40, 160],
    [125, 93, 255],
    [36, 26, 84],
    [165, 147, 255],
  ],
  tint: { h: 285, c: 0.2 },
}

/** The results' award spotlight: brand purple with warm gold. */
export const SPOTLIGHT_PALETTE: CoverPalette = {
  colors: [
    [109, 74, 255],
    [245, 181, 68],
    [64, 40, 160],
    [125, 93, 255],
    [36, 26, 84],
  ],
  tint: { h: 300, c: 0.16 },
}

/** Points with thousands separators (`2,450`), the same in both locales. */
export const formatPoints = (n: number): string => n.toLocaleString('en-US')
