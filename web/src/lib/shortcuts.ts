import { msg } from '@/i18n/index.ts'

/**
 * The one table of global shortcuts (DESIGN.md "Keyboard shortcuts"). The key handler (app/useGlobalShortcuts),
 * the tooltips (`shortcutLabel`) and the help panel all read from it, so they cannot disagree.
 */
export type ShortcutId =
  | 'playPause'
  | 'next'
  | 'previous'
  | 'seekForward'
  | 'seekBack'
  | 'shuffle'
  | 'loop'
  | 'autoplay'
  | 'fullscreen'
  | 'toggleUpNext'
  | 'toggleLyrics'
  | 'toggleListeners'
  | 'search'
  | 'searchAlt'
  | 'goHome'
  | 'goQueue'
  | 'goSearch'
  | 'goHistory'
  | 'goPlaylists'
  | 'goFavorites'
  | 'goCharts'
  | 'goQuiz'
  | 'quizAnswer'
  | 'help'
  | 'close'
  | 'removeTrack'
  | 'moveTrack'
  | 'playNext'
  | 'playNow'

export type ShortcutGroup = 'playback' | 'queue' | 'view'

export interface ShortcutDef {
  id: ShortcutId
  group: ShortcutGroup
  /** Shown in tooltips and the help panel, e.g. "Shift+→". */
  keys: string
  label: string
  /** `KeyboardEvent.key`, lower-cased; null = handled elsewhere (Esc is the overlays' own). */
  key: string | null
  /** Required Shift state; `any` for symbols like "?" whose key already encodes it. */
  shift: boolean | 'any'
  /** Playback shortcuts are ignored while the viewer cannot control the player. */
  needsControl: boolean
  /** Restricted by DJ mode: ignored while the viewer is not a DJ (seek, shuffle, loop, autoplay). Skipping depends on whose track it is, so the handler decides. */
  needsDj?: true
  /** Needs Ctrl (or Cmd on a Mac) held; every other shortcut ignores key presses with a modifier. */
  ctrl?: true
  /** A two-key sequence: this shortcut fires on `key` when `after` was pressed within SEQUENCE_MS before. */
  after?: string
  /** Handled by a component of its own (the queue list's Delete and Ctrl+Up/Down, the full-screen player's Q and Shift+L), not by the global key handler. */
  local?: true
}

/** The label is a getter: it reads the active dictionary each time, so a language switch shows at once. */
const def = (d: Omit<ShortcutDef, 'label'>): ShortcutDef => ({
  ...d,
  get label() {
    return msg.shortcuts.labels[d.id]
  },
})

export const SHORTCUTS: readonly ShortcutDef[] = [
  def({ id: 'playPause', group: 'playback', keys: 'Space', key: ' ', shift: false, needsControl: true }),
  def({ id: 'next', group: 'playback', keys: 'Shift+→', key: 'arrowright', shift: true, needsControl: true }),
  def({ id: 'previous', group: 'playback', keys: 'Shift+←', key: 'arrowleft', shift: true, needsControl: true }),
  def({ id: 'seekForward', group: 'playback', keys: '→', key: 'arrowright', shift: false, needsControl: true, needsDj: true }),
  def({ id: 'seekBack', group: 'playback', keys: '←', key: 'arrowleft', shift: false, needsControl: true, needsDj: true }),
  def({ id: 'shuffle', group: 'playback', keys: 'S', key: 's', shift: false, needsControl: true, needsDj: true }),
  def({ id: 'loop', group: 'playback', keys: 'L', key: 'l', shift: false, needsControl: true, needsDj: true }),
  def({ id: 'autoplay', group: 'playback', keys: 'A', key: 'a', shift: false, needsControl: true, needsDj: true }),
  def({ id: 'removeTrack', group: 'queue', keys: 'Delete / Backspace', key: null, shift: false, needsControl: true, local: true }),
  def({ id: 'moveTrack', group: 'queue', keys: 'Ctrl+↑ / Ctrl+↓', key: null, shift: false, needsControl: true, local: true }),
  def({ id: 'playNext', group: 'queue', keys: 'Alt+↵', key: null, shift: false, needsControl: true, local: true }),
  def({ id: 'playNow', group: 'queue', keys: 'Alt+Shift+↵', key: null, shift: false, needsControl: true, local: true }),
  def({ id: 'fullscreen', group: 'view', keys: 'F', key: 'f', shift: false, needsControl: false }),
  def({ id: 'toggleUpNext', group: 'view', keys: 'Q', key: 'q', shift: false, needsControl: false, local: true }),
  def({ id: 'toggleLyrics', group: 'view', keys: 'Shift+L', key: 'l', shift: true, needsControl: false, local: true }),
  def({ id: 'toggleListeners', group: 'view', keys: 'U', key: 'u', shift: false, needsControl: false, local: true }),
  def({ id: 'search', group: 'view', keys: '/', key: '/', shift: 'any', needsControl: false }),
  def({ id: 'searchAlt', group: 'view', keys: 'Ctrl+K', key: 'k', shift: false, needsControl: false, ctrl: true }),
  def({ id: 'goHome', group: 'view', keys: 'G O', key: 'o', shift: false, needsControl: false, after: 'g' }),
  def({ id: 'goQueue', group: 'view', keys: 'G Q', key: 'q', shift: false, needsControl: false, after: 'g' }),
  def({ id: 'goSearch', group: 'view', keys: 'G S', key: 's', shift: false, needsControl: false, after: 'g' }),
  def({ id: 'goHistory', group: 'view', keys: 'G H', key: 'h', shift: false, needsControl: false, after: 'g' }),
  def({ id: 'goPlaylists', group: 'view', keys: 'G P', key: 'p', shift: false, needsControl: false, after: 'g' }),
  def({ id: 'goFavorites', group: 'view', keys: 'G F', key: 'f', shift: false, needsControl: false, after: 'g' }),
  def({ id: 'goCharts', group: 'view', keys: 'G C', key: 'c', shift: false, needsControl: false, after: 'g' }),
  def({ id: 'goQuiz', group: 'view', keys: 'G Z', key: 'z', shift: false, needsControl: false, after: 'g' }),
  def({ id: 'quizAnswer', group: 'view', keys: '1 – 4', key: null, shift: false, needsControl: false, local: true }),
  def({ id: 'help', group: 'view', keys: '?', key: '?', shift: 'any', needsControl: false }),
  def({ id: 'close', group: 'view', keys: 'Esc', key: null, shift: false, needsControl: false }),
]

/** Text for a tooltip's Kbd, e.g. shortcutLabel('next') === 'Shift+→'. */
export function shortcutLabel(id: ShortcutId): string {
  return SHORTCUTS.find((s) => s.id === id)!.keys
}

export interface KeyLike {
  key: string
  shiftKey: boolean
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
}

/** How long after the first key of a sequence (G) the second one still counts. */
export const SEQUENCE_MS = 1000

/** The shortcut a key press triggers. Only shortcuts marked `ctrl` match with Ctrl or Meta held; Alt never matches. */
export function matchShortcut(e: KeyLike): ShortcutDef | undefined {
  if (e.altKey) return undefined
  const key = e.key.toLowerCase()
  const mod = e.ctrlKey || e.metaKey
  return SHORTCUTS.find((s) => !s.after && !!s.ctrl === mod && s.key === key && (s.shift === 'any' || s.shift === e.shiftKey))
}

/** Whether this key press can be the first key of a sequence (G). */
export function isSequenceStart(e: KeyLike): boolean {
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false
  const key = e.key.toLowerCase()
  return SHORTCUTS.some((s) => s.after === key)
}

/** The sequence shortcut completed by this key press, given the first key that was pressed. */
export function matchSequence(first: string, e: KeyLike): ShortcutDef | undefined {
  if (e.ctrlKey || e.altKey || e.metaKey) return undefined
  const key = e.key.toLowerCase()
  return SHORTCUTS.find((s) => s.after === first && s.key === key && s.shift === e.shiftKey)
}

const TEXT_INPUT_TYPES = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'image', 'file', 'color'])

/**
 * Whether keys typed here belong to the field: text inputs, textareas, selects and editable
 * content. Range inputs (React Aria's slider thumbs) are not text: F and friends still work
 * after you drag the progress bar.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest('[contenteditable=""], [contenteditable="true"]')) return true
  const field = target.closest('input, textarea, select')
  if (!field) return false
  if (field instanceof HTMLInputElement) return !TEXT_INPUT_TYPES.has(field.type)
  return true
}

/**
 * Whether a window-level key press belongs to a text field. Checks the event target and also the
 * focused element: React Aria's Autocomplete forwards the input's keydowns as untrusted clones
 * dispatched on the collection (or its virtually focused item), so `e.target` is a list element
 * while the input still has focus. Treating the clone as a shortcut would preventDefault it, and
 * Autocomplete then cancels the original keydown, so the letter is never typed.
 */
export function isTypingEvent(e: { target: EventTarget | null }): boolean {
  return isTypingTarget(e.target) || isTypingTarget(document.activeElement)
}
