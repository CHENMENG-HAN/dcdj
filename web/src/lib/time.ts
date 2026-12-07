import { currentLocale, msg } from '@/i18n/index.ts'
import type { HistoryItem } from '@/types.ts'

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

/** Whole calendar days from `date` to `now` in the viewer's time zone (0 = today, 1 = yesterday). */
export function daysAgo(date: Date, now: Date): number {
  return Math.round((startOfDay(now).getTime() - startOfDay(date).getTime()) / 86_400_000)
}

/** "12 分鐘前" / "12 min ago" in the active locale; under a minute is "now". `now` is a parameter so it is testable. */
export function formatRelative(iso: string, now: Date): string {
  const rtf = new Intl.RelativeTimeFormat(currentLocale(), { numeric: 'auto', style: 'short' })
  const sec = Math.round((new Date(iso).getTime() - now.getTime()) / 1000)
  const abs = Math.abs(sec)
  if (abs < 45) return rtf.format(0, 'second')
  if (abs < 3600) return rtf.format(Math.round(sec / 60), 'minute')
  if (abs < 86_400) return rtf.format(Math.round(sec / 3600), 'hour')
  return rtf.format(Math.round(sec / 86_400), 'day')
}

/** Time of day, e.g. "下午3:05" / "3:05 PM". */
export function formatClock(iso: string): string {
  return new Intl.DateTimeFormat(currentLocale(), { hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

/** "今天" / "昨天" / a localized date (with the year only when it is not this year). */
export function dayLabel(date: Date, now: Date): string {
  const n = daysAgo(date, now)
  if (n === 0) return msg.history.today
  if (n === 1) return msg.history.yesterday
  const withYear = date.getFullYear() !== now.getFullYear()
  return new Intl.DateTimeFormat(currentLocale(), { year: withYear ? 'numeric' : undefined, month: 'long', day: 'numeric', weekday: 'short' }).format(date)
}

export interface DayGroup {
  /** Local calendar day, yyyy-mm-dd. */
  key: string
  date: Date
  items: HistoryItem[]
}

/** Groups newest-first items by local calendar day, keeping their order. */
export function groupByDay(items: readonly HistoryItem[]): DayGroup[] {
  const groups: DayGroup[] = []
  for (const item of items) {
    const d = new Date(item.playedAt)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.items.push(item)
    else groups.push({ key, date: d, items: [item] })
  }
  return groups
}

/** A calendar date for a list column, e.g. "2026年11月22日" / "Nov 22, 2026". */
export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(currentLocale(), { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(iso))
}

/** Month and day, e.g. "11月22日" / "Nov 22": a name for something made today ("Queue Nov 22"). */
export function formatMonthDay(date: Date): string {
  return new Intl.DateTimeFormat(currentLocale(), { month: 'short', day: 'numeric' }).format(date)
}
