/** 0 -> "0:00", 83_000 -> "1:23", 3_723_000 -> "1:02:03". Unknown (0 with `unknown`) shows a dash. */
export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** First visible character, for avatar and cover fallbacks (works for CJK and emoji). */
export function initial(text: string): string {
  const first = [...text.trim()][0]
  return first ? first.toUpperCase() : '?'
}

/** Stable hue 0..359 derived from text, so each track gets its own placeholder cover. */
export function hueFrom(text: string): number {
  let h = 0
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return h % 360
}

/** Minutes and seconds, for spoken values ("0 分 42 秒"). */
export function minSec(ms: number): { m: number; s: number } {
  const total = Math.max(0, Math.floor(ms / 1000))
  return { m: Math.floor(total / 60), s: total % 60 }
}
