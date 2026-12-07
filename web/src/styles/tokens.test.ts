import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')

/** `--name: value;` declarations inside the first block whose selector matches `selector`. */
function declarations(source: string, selector: RegExp): Record<string, string> {
  const open = selector.exec(source)
  if (!open) throw new Error(`selector not found: ${selector}`)
  const start = source.indexOf('{', open.index) + 1
  const end = source.indexOf('}', start)
  const out: Record<string, string> = {}
  for (const m of source.slice(start, end).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim()
  return out
}

const dark = declarations(css, /^:root,\s*\n\[data-theme='dark'\]/m)
const mediaStart = css.indexOf('@media (prefers-color-scheme: light)')
const light = declarations(css.slice(mediaStart), /:root:not\(\[data-theme\]\)\s*\{/)
const lightForced = declarations(css, /^\[data-theme='light'\]/m)

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

const modes = { dark, light } as const
const texts = ['--text', '--text-muted', '--text-subtle', '--accent-text']
const grounds = ['--bg', '--surface-1', '--surface-2']

describe('tokens.css', () => {
  it('defines the same tokens in both modes', () => {
    expect(Object.keys(light).sort()).toEqual(Object.keys(dark).sort())
  })

  it('keeps the forced [data-theme="light"] copy identical to the media query', () => {
    expect(lightForced).toEqual(light)
  })

  describe.each(Object.entries(modes))('%s mode contrast (WCAG AA 4.5:1)', (_mode, t) => {
    it.each(texts.flatMap((fg) => grounds.map((bg) => [fg, bg] as const)))('%s on %s', (fg, bg) => {
      expect(contrast(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(4.5)
    })

    it('--on-accent on --accent', () => {
      expect(contrast(t['--on-accent']!, t['--accent']!)).toBeGreaterThanOrEqual(4.5)
    })
  })
})

/**
 * A tiny cascade for the colour rules: which block's `--bg` / `color-scheme` wins for <html> with
 * a given data-theme under a given system scheme. Only the selector forms tokens.css uses are
 * understood; anything else throws, so a new form has to be taught here on purpose.
 */
interface Rule {
  selector: string
  inLightMedia: boolean
  order: number
  decl: Record<string, string>
}

function colorRules(): Rule[] {
  const rules: Rule[] = []
  const re = /([^{}]+)\{/g
  let m: RegExpExecArray | null
  // Walk the top-level and @media-nested rule blocks in source order.
  let mediaEnd = -1
  while ((m = re.exec(css))) {
    const head = m[1]!.replace(/\/\*[\s\S]*?\*\//g, '').trim()
    const bodyStart = m.index + m[0].length
    const bodyEnd = css.indexOf('}', bodyStart)
    if (head.startsWith('@media')) {
      mediaEnd = css.indexOf('\n}', bodyStart)
      continue
    }
    if (head.startsWith('@')) {
      re.lastIndex = bodyEnd
      continue
    }
    const decl = Object.fromEntries([...css.slice(bodyStart, bodyEnd).matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1]!, d[2]!.trim()]))
    re.lastIndex = bodyEnd
    if (!('--bg' in decl)) continue
    const inMedia = mediaEnd > bodyStart
    for (const selector of head.split(',').map((x) => x.trim())) rules.push({ selector, inLightMedia: inMedia, order: rules.length, decl })
  }
  return rules
}

function matches(selector: string, theme: 'light' | 'dark' | undefined): boolean {
  switch (selector) {
    case ':root':
      return true
    case ":root:not([data-theme])":
      return theme === undefined
    case "[data-theme='dark']":
      return theme === 'dark'
    case "[data-theme='light']":
      return theme === 'light'
    case "[data-scheme='dark']":
      return false // a subtree override (the full-screen neon background), never <html>
    default:
      throw new Error(`unknown selector in tokens.css: ${selector}`)
  }
}

function specificity(selector: string): number {
  // [classes/attributes/pseudo-classes] counted; :not() counts its argument.
  return (selector.match(/:root|\[[^\]]+\]/g) ?? []).length
}

function winner(theme: 'light' | 'dark' | undefined, systemLight: boolean): Record<string, string> {
  const candidates = colorRules().filter((r) => matches(r.selector, theme) && (!r.inLightMedia || systemLight))
  candidates.sort((a, b) => specificity(a.selector) - specificity(b.selector) || a.order - b.order)
  return candidates.at(-1)!.decl
}

describe('manual theme override on <html>', () => {
  it.each([
    [undefined, true, 'light'],
    [undefined, false, 'dark'],
    ['light', true, 'light'],
    ['light', false, 'light'],
    ['dark', true, 'dark'],
    ['dark', false, 'dark'],
  ] as const)('data-theme=%s with a light system=%s resolves to %s', (theme, systemLight, expected) => {
    const decl = winner(theme, systemLight)
    expect(decl['--bg']).toBe(modes[expected]['--bg'])
    expect(decl['color-scheme']).toBe(expected)
  })

  it('keeps the media query from applying once <html> has a data-theme', () => {
    const mediaRule = colorRules().find((r) => r.inLightMedia)!
    expect(mediaRule.selector).toBe(':root:not([data-theme])')
  })

  it('declares color-scheme in every colour block, so scrollbars and form controls follow', () => {
    for (const rule of colorRules()) expect(rule.decl['color-scheme'], rule.selector).toMatch(/^(light|dark)$/)
  })
})
