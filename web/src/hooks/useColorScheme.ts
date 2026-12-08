import type { Scheme } from '@/lib/color.ts'
import { useTheme } from './useTheme.ts'

/** The color scheme in effect: the viewer's manual choice, or the system's (DESIGN.md "Design tokens"). */
export function useColorScheme(): Scheme {
  return useTheme().scheme
}
