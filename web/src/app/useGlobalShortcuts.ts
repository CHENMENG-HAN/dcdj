import { useEffect, useRef } from 'react'
import { nextLoop, SEEK_STEP_MS, seekTarget } from '@/lib/playback.ts'
import { isSequenceStart, isTypingEvent, matchSequence, matchShortcut, SEQUENCE_MS, type ShortcutDef, type ShortcutId } from '@/lib/shortcuts.ts'
import type { PlayerState } from '@/types.ts'

export interface ShortcutActions {
  togglePause: () => unknown
  skip: () => unknown
  previous: () => unknown
  shuffle: () => unknown
  setLoop: (mode: PlayerState['loop']) => unknown
  setAutoplay: (enabled: boolean) => unknown
  seek: (ms: number) => unknown
}

export interface ShortcutContext {
  player: PlayerState
  /** Viewer may not control playback (permission or connection). Only F, ? and Esc still work. */
  blocked: boolean
  /** Something is playing or queued; transport shortcuts do nothing otherwise. */
  hasTrack: boolean
  /** DJ mode is on and the viewer is not a DJ: seek, shuffle, loop and autoplay do nothing (quietly: the buttons say why). Missing means no restriction. */
  djLocked?: boolean
  /** The current track may be skipped (a DJ, or it is the viewer's or Autoplay's). Missing means yes. */
  canSkip?: boolean
  /** A quiz game owns the player: no playback shortcut works. */
  quizLock?: boolean
  /** A modal other than the full-screen player is open (the help panel, the search palette). */
  modalOpen: boolean
  actions: ShortcutActions
  onToggleFullscreen: () => void
  onToggleHelp: () => void
  /** `/` and Ctrl+K. */
  onOpenSearch: () => void
  /** G then O, G then Q, G then S, G then H, G then P, G then F, G then C and G then Z. */
  onGoHome: () => void
  onGoQueue: () => void
  onGoSearch: () => void
  onGoHistory: () => void
  onGoPlaylists: () => void
  onGoFavorites?: () => void
  onGoCharts: () => void
  onGoQuiz?: () => void
}

/**
 * Global keyboard shortcuts for the guild page. Esc is not handled here: the full-screen player
 * and the help panel are React Aria modals, which close the top-most one themselves.
 */
export function useGlobalShortcuts(context: ShortcutContext) {
  const ctx = useRef(context)
  useEffect(() => {
    ctx.current = context
  })
  const prefix = useRef<{ key: string; at: number } | null>(null) // the G of a pending G Q / G S

  useEffect(() => {
    const handlers: Partial<Record<ShortcutId, () => void>> = {
      playPause: () => ctx.current.hasTrack && void ctx.current.actions.togglePause(),
      next: () => ctx.current.hasTrack && ctx.current.canSkip !== false && void ctx.current.actions.skip(),
      previous: () => ctx.current.hasTrack && void ctx.current.actions.previous(),
      seekForward: () => seek(SEEK_STEP_MS),
      seekBack: () => seek(-SEEK_STEP_MS),
      shuffle: () => void ctx.current.actions.shuffle(),
      loop: () => void ctx.current.actions.setLoop(nextLoop(ctx.current.player.loop)),
      autoplay: () => void ctx.current.actions.setAutoplay(ctx.current.player.autoplay !== true),
      fullscreen: () => ctx.current.onToggleFullscreen(),
      help: () => ctx.current.onToggleHelp(),
      search: () => ctx.current.onOpenSearch(),
      searchAlt: () => ctx.current.onOpenSearch(),
      goHome: () => ctx.current.onGoHome(),
      goQueue: () => ctx.current.onGoQueue(),
      goSearch: () => ctx.current.onGoSearch(),
      goHistory: () => ctx.current.onGoHistory(),
      goPlaylists: () => ctx.current.onGoPlaylists(),
      goFavorites: () => ctx.current.onGoFavorites?.(),
      goCharts: () => ctx.current.onGoCharts(),
      goQuiz: () => ctx.current.onGoQuiz?.(),
    }

    function seek(delta: number) {
      const { player, hasTrack, actions } = ctx.current
      if (!hasTrack) return
      void actions.seek(seekTarget(player.positionMs, delta, player.current?.durationMs ?? 0))
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return
      if (isTypingEvent(e)) return
      // Menus own their keys (type-ahead, arrows).
      if (e.target instanceof Element && e.target.closest('[role="menu"]')) return
      // Lists own their arrow keys (row navigation): seeking must not also fire there.
      // Shift+arrows are not used by lists (selection is off), so skip and previous keep working.
      if (e.key.startsWith('Arrow') && !e.shiftKey && e.target instanceof Element && e.target.closest('[role="grid"]')) return
      const pending = prefix.current
      prefix.current = null
      let shortcut: ShortcutDef | undefined
      if (pending && Date.now() - pending.at <= SEQUENCE_MS) shortcut = matchSequence(pending.key, e)
      if (!shortcut && isSequenceStart(e)) {
        if (!ctx.current.modalOpen) prefix.current = { key: e.key.toLowerCase(), at: Date.now() }
        return
      }
      shortcut ??= matchShortcut(e)
      const handler = shortcut && handlers[shortcut.id]
      if (!shortcut || !handler) return
      const { blocked, modalOpen } = ctx.current
      if (modalOpen && shortcut.id !== 'help') return
      if (shortcut.needsControl && blocked) return
      if (shortcut.needsControl && ctx.current.quizLock) return
      if (shortcut.needsDj && ctx.current.djLocked) return
      e.preventDefault()
      handler()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
