/**
 * Synthesized Web Audio UI sound effects for the music quiz (docs/features/quiz.md, M25b).
 * Uses zero external audio files, respects a persisted mute toggle, and never interferes with Discord voice.
 */

const STORAGE_KEY = 'dcdj.quiz.sfxMuted'

let ctx: AudioContext | null = null

function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!ctx) {
    try {
      ctx = new Ctor()
    } catch {
      return null
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
  return ctx
}

export function isSfxMuted(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function setSfxMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, muted ? '1' : '0')
  } catch {
    // ignore storage failures in private browsing
  }
}

function tone(freq: number, duration: number, opts: { type?: OscillatorType; gain?: number; delay?: number; endFreq?: number } = {}) {
  if (isSfxMuted()) return
  const ac = audioContext()
  if (!ac) return
  try {
    const start = ac.currentTime + (opts.delay ?? 0)
    const osc = ac.createOscillator()
    const g = ac.createGain()
    osc.type = opts.type ?? 'sine'
    osc.frequency.setValueAtTime(freq, start)
    if (opts.endFreq) osc.frequency.exponentialRampToValueAtTime(opts.endFreq, start + duration)
    const peak = opts.gain ?? 0.08
    g.gain.setValueAtTime(0.0001, start)
    g.gain.linearRampToValueAtTime(peak, start + 0.012)
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration)
    osc.connect(g)
    g.connect(ac.destination)
    osc.start(start)
    osc.stop(start + duration + 0.02)
  } catch {
    // ignore audio scheduling errors
  }
}

export const quizSfx = {
  lock() {
    tone(520, 0.07, { type: 'triangle', gain: 0.07, endFreq: 680 })
  },
  tick(urgent = false) {
    tone(urgent ? 880 : 660, 0.055, { type: 'sine', gain: urgent ? 0.07 : 0.045 })
  },
  correct(streak = 1) {
    const semitones = Math.min(streak - 1, 6)
    const base = 523.25 * 2 ** (semitones / 12) // C5 rising with streak
    tone(base, 0.12, { type: 'triangle', gain: 0.08 })
    tone(base * 1.25, 0.18, { type: 'triangle', gain: 0.08, delay: 0.09 })
  },
  wrong() {
    tone(220, 0.14, { type: 'sawtooth', gain: 0.05, endFreq: 175 })
    tone(165, 0.2, { type: 'sawtooth', gain: 0.05, delay: 0.12, endFreq: 140 })
  },
  powerup() {
    tone(440, 0.08, { type: 'sine', gain: 0.07 })
    tone(660, 0.1, { type: 'sine', gain: 0.07, delay: 0.06 })
    tone(880, 0.14, { type: 'triangle', gain: 0.08, delay: 0.12 })
  },
  fanfare() {
    const notes = [523.25, 659.25, 783.99, 1046.5]
    notes.forEach((f, i) => {
      tone(f, i === notes.length - 1 ? 0.36 : 0.12, { type: 'triangle', gain: 0.08, delay: i * 0.1 })
    })
  },
}
