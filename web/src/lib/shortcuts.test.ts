import { afterEach, describe, expect, it } from 'vitest'
import { isSequenceStart, isTypingEvent, isTypingTarget, matchSequence, matchShortcut, SHORTCUTS, shortcutLabel } from './shortcuts.ts'

type Event = Parameters<typeof matchShortcut>[0]
const key = (k: string, extra: Partial<Event> = {}) =>
  matchShortcut({ key: k, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...extra })?.id

const seq = (first: string, k: string, extra: Partial<Event> = {}) =>
  matchSequence(first, { key: k, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...extra })?.id

describe('sequences', () => {
  it('G starts a sequence, and G Q / G S finish it', () => {
    expect(isSequenceStart({ key: 'g', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false })).toBe(true)
    expect(isSequenceStart({ key: 'G', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false })).toBe(false)
    expect(isSequenceStart({ key: 'g', shiftKey: false, ctrlKey: true, altKey: false, metaKey: false })).toBe(false)
    expect(isSequenceStart({ key: 'x', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false })).toBe(false)
    expect(seq('g', 'o')).toBe('goHome')
    expect(seq('g', 'q')).toBe('goQueue')
    expect(seq('g', 's')).toBe('goSearch')
    expect(seq('g', 'h')).toBe('goHistory')
    expect(seq('g', 'p')).toBe('goPlaylists')
    expect(seq('g', 'f')).toBe('goFavorites')
    expect(seq('g', 'c')).toBe('goCharts')
    expect(seq('g', 'x')).toBeUndefined()
    expect(seq('x', 'q')).toBeUndefined()
    expect(seq('g', 'q', { ctrlKey: true })).toBeUndefined()
  })
})

describe('matchShortcut', () => {
  it('maps the documented keys', () => {
    expect(key(' ')).toBe('playPause')
    expect(key('ArrowRight')).toBe('seekForward')
    expect(key('ArrowLeft')).toBe('seekBack')
    expect(key('ArrowRight', { shiftKey: true })).toBe('next')
    expect(key('ArrowLeft', { shiftKey: true })).toBe('previous')
    expect(key('ArrowUp')).toBeUndefined() // the volume is the server's, set in its settings
    expect(key('m')).toBeUndefined()
    expect(key('s')).toBe('shuffle')
    expect(key('l')).toBe('loop')
    expect(key('a')).toBe('autoplay')
    expect(key('f')).toBe('fullscreen')
    expect(key('?', { shiftKey: true })).toBe('help')
    expect(key('/')).toBe('search')
  })

  it('opens search with Ctrl+K or Cmd+K, and only with the modifier', () => {
    expect(key('k', { ctrlKey: true })).toBe('searchAlt')
    expect(key('K', { metaKey: true })).toBe('searchAlt')
    expect(key('k')).toBeUndefined()
    expect(key('k', { ctrlKey: true, shiftKey: true })).toBeUndefined()
    expect(key('/', { ctrlKey: true })).toBeUndefined()
  })

  it('never matches the second key of a sequence on its own', () => {
    expect(key('s')).toBe('shuffle')
    expect(key('q')).toBe('toggleUpNext') // a lone Q is the full-screen panel's; G Q is the sequence
  })

  it('keeps L for loop and gives Shift+L to the lyrics panel', () => {
    expect(key('l')).toBe('loop')
    expect(key('L', { shiftKey: true })).toBe('toggleLyrics')
    expect(SHORTCUTS.find((s) => s.id === 'toggleLyrics')?.local).toBe(true)
  })

  it('gives U to the listeners panel as a local view shortcut', () => {
    expect(key('u')).toBe('toggleListeners')
    expect(SHORTCUTS.find((s) => s.id === 'toggleListeners')).toMatchObject({ group: 'view', keys: 'U', local: true })
  })

  it('is not case sensitive for letters (Caps Lock)', () => {
    expect(key('S')).toBe('shuffle')
  })

  it('ignores combinations with Ctrl, Alt or Meta unless the shortcut asks for the modifier', () => {
    expect(key('m', { ctrlKey: true })).toBeUndefined()
    expect(key('s', { metaKey: true })).toBeUndefined()
    expect(key(' ', { altKey: true })).toBeUndefined()
  })

  it('does not match unknown keys or Escape (handled by the overlays)', () => {
    expect(key('x')).toBeUndefined()
    expect(key('Escape')).toBeUndefined()
  })

  it('never matches list-local shortcuts (Delete and Backspace belong to the queue list)', () => {
    expect(key('Delete')).toBeUndefined()
    expect(key('Backspace')).toBeUndefined()
    expect(SHORTCUTS.find((s) => s.id === 'removeTrack')).toMatchObject({ group: 'queue', local: true })
  })

  it('lists Alt+Enter (play next) as a search-local shortcut, never matched globally', () => {
    expect(SHORTCUTS.find((s) => s.id === 'playNext')).toMatchObject({ group: 'queue', keys: 'Alt+↵', local: true })
    expect(key('Enter', { altKey: true })).toBeUndefined()
  })

  it('lists Alt+Shift+Enter (play now) as a search-local shortcut, never matched globally', () => {
    expect(SHORTCUTS.find((s) => s.id === 'playNow')).toMatchObject({ group: 'queue', keys: 'Alt+Shift+↵', local: true })
    expect(key('Enter', { altKey: true, shiftKey: true })).toBeUndefined()
  })

  it('lists Ctrl+Up / Ctrl+Down as a queue shortcut of the list itself, never matched globally', () => {
    expect(SHORTCUTS.find((s) => s.id === 'moveTrack')).toMatchObject({
      group: 'queue',
      keys: 'Ctrl+↑ / Ctrl+↓',
      label: '上移/下移選取的歌曲',
      local: true,
    })
    const ctrl = (k: string) => matchShortcut({ key: k, shiftKey: false, ctrlKey: true, altKey: false, metaKey: false })
    expect(ctrl('ArrowUp')).toBeUndefined()
    expect(ctrl('ArrowDown')).toBeUndefined()
  })

  it('has unique ids and feeds the tooltip label', () => {
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length)
    expect(shortcutLabel('next')).toBe('Shift+→')
  })
})

describe('isTypingTarget', () => {
  const make = (html: string) => {
    document.body.innerHTML = html
    return document.body.firstElementChild
  }

  it('is true for text fields and editable content', () => {
    expect(isTypingTarget(make('<input type="text">'))).toBe(true)
    expect(isTypingTarget(make('<input>'))).toBe(true)
    expect(isTypingTarget(make('<textarea></textarea>'))).toBe(true)
    expect(isTypingTarget(make('<div contenteditable="true"><span></span></div>')?.firstElementChild ?? null)).toBe(true)
  })

  it('is false for buttons, range inputs and nothing', () => {
    expect(isTypingTarget(make('<input type="range">'))).toBe(false)
    expect(isTypingTarget(make('<button>x</button>'))).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
  })
})

describe('isTypingEvent', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('is true when the target is not a field but the focused element is (Autocomplete forwards keydowns to the list)', () => {
    document.body.innerHTML = '<input id="f"><div id="list"></div>'
    document.querySelector<HTMLInputElement>('#f')!.focus()
    expect(isTypingEvent({ target: document.querySelector('#list') })).toBe(true)
  })

  it('is true when the target is a field', () => {
    document.body.innerHTML = '<input id="f">'
    expect(isTypingEvent({ target: document.querySelector('#f') })).toBe(true)
  })

  it('is false when neither the target nor the focus is a text field', () => {
    document.body.innerHTML = '<button id="b">x</button><input type="range" id="r"><div id="list"></div>'
    document.querySelector<HTMLElement>('#b')!.focus()
    expect(isTypingEvent({ target: document.querySelector('#list') })).toBe(false)
    document.querySelector<HTMLElement>('#r')!.focus()
    expect(isTypingEvent({ target: document.body })).toBe(false)
  })
})
