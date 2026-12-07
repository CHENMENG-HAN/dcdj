import { currentLocale } from '@/i18n/index.ts'
import { rgbToOklch, type Tint } from '@/lib/color.ts'
import type { Rgb } from '@/lib/fx/types.ts'
import type { RadioStation } from '@/types.ts'

/** The station's name in the viewer's language. */
export const stationName = (s: Pick<RadioStation, 'name'>): string => s.name[currentLocale()]

/** `#rrggbb` to RGB; an unreadable colour is a neutral grey (the server already checks the format). */
export function hexToRgb(hex: string): Rgb {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : [128, 128, 128]
}

/** The card and capsule background: the station's colours as one diagonal gradient (a style value, set through the DOM). */
export const stationGradient = (s: Pick<RadioStation, 'colors'>): string => `linear-gradient(135deg, ${s.colors.join(', ')})`

/**
 * The station's colours in the shape of a cover palette, so the full-screen background takes the station's look while a
 * radio track plays: five colours (repeated as needed) and the first one as the `classic` wash's tint.
 */
export function stationPalette(s: Pick<RadioStation, 'colors'>): { colors: Rgb[]; tint: Tint } {
  const rgb = s.colors.map(hexToRgb)
  const colors = Array.from({ length: 5 }, (_, i) => rgb[i % rgb.length]!)
  const { c, h } = rgbToOklch(...colors[0]!)
  return { colors, tint: { c, h } }
}
