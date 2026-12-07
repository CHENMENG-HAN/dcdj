import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localeStore } from '@/lib/locale.ts'
import { formatRoomActivity } from './roomActivity.ts'
import type { RoomActivity } from '@/types.ts'

const actor = { id: 'u2', name: 'Aiko' }
const act = (over: Partial<RoomActivity>): RoomActivity => ({
  id: 'a1',
  kind: 'join',
  actor,
  at: '2026-11-24T06:00:00.000Z',
  ...over,
})

describe('formatRoomActivity', () => {
  beforeEach(() => localeStore.set('zh-TW'))
  afterEach(() => localeStore.set('zh-TW'))

  it('formats all activity kinds in zh-TW', () => {
    expect(formatRoomActivity(act({ kind: 'join' }))).toBe('Aiko 加入語音頻道')
    expect(formatRoomActivity(act({ kind: 'leave' }))).toBe('Aiko 離開語音頻道')
    expect(formatRoomActivity(act({ kind: 'play', title: 'Lemon' }))).toBe('Aiko 點播了《Lemon》')
    expect(formatRoomActivity(act({ kind: 'play', title: 'Lemon', placement: 'end' }))).toBe('Aiko 點播了《Lemon》')
    expect(formatRoomActivity(act({ kind: 'play', title: 'Lemon', placement: 'next' }))).toBe('Aiko 插播《Lemon》')
    expect(formatRoomActivity(act({ kind: 'play', title: 'Lemon', placement: 'now' }))).toBe('Aiko 立即播放《Lemon》')
    expect(formatRoomActivity(act({ kind: 'play', title: 'Chill Mix', count: 12 }))).toBe('Aiko 加入《Chill Mix》等 12 首')
    expect(formatRoomActivity(act({ kind: 'play', count: 5 }))).toBe('Aiko 加入了 5 首歌')
    expect(formatRoomActivity(act({ kind: 'skip', title: 'Lemon' }))).toBe('Aiko 跳過《Lemon》')
    expect(formatRoomActivity(act({ kind: 'skip' }))).toBe('Aiko 跳過了這首歌')
    expect(formatRoomActivity(act({ kind: 'previous', restarted: true }))).toBe('Aiko 重播了這首歌')
    expect(formatRoomActivity(act({ kind: 'previous', restarted: false }))).toBe('Aiko 切回上一首')
    expect(formatRoomActivity(act({ kind: 'like' }))).toBe('Aiko 收藏了這首歌')
  })

  it('formats all activity kinds in en with proper singular/plural and no exclamation marks', () => {
    localeStore.set('en')
    const outputs = [
      formatRoomActivity(act({ kind: 'join' })),
      formatRoomActivity(act({ kind: 'leave' })),
      formatRoomActivity(act({ kind: 'play', title: 'Lemon' })),
      formatRoomActivity(act({ kind: 'play', title: 'Lemon', placement: 'next' })),
      formatRoomActivity(act({ kind: 'play', title: 'Lemon', placement: 'now' })),
      formatRoomActivity(act({ kind: 'play', title: 'Chill Mix', count: 12 })),
      formatRoomActivity(act({ kind: 'play', count: 2 })),
      formatRoomActivity(act({ kind: 'skip', title: 'Lemon' })),
      formatRoomActivity(act({ kind: 'previous', restarted: true })),
      formatRoomActivity(act({ kind: 'previous', restarted: false })),
      formatRoomActivity(act({ kind: 'like' })),
    ]
    expect(outputs).toEqual([
      'Aiko joined voice',
      'Aiko left voice',
      'Aiko queued “Lemon”',
      'Aiko queued “Lemon” next',
      'Aiko played “Lemon”',
      'Aiko added 12 songs from “Chill Mix”',
      'Aiko added 2 songs',
      'Aiko skipped “Lemon”',
      'Aiko restarted the track',
      'Aiko went to the previous track',
      'Aiko liked this song',
    ])
    for (const s of outputs) expect(s).not.toContain('!')
  })
})
