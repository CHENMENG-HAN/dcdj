import { describe, expect, it } from 'vitest'
import { localeStore } from '@/lib/locale.ts'
import { AUTOPLAY_ID, canManageTrack, isAutoplay, playerRequestedBy, queueRequestedBy, requesterName } from './requester.ts'

const autoplay = { id: AUTOPLAY_ID, name: 'Autoplay' }
const mei = { id: 'u1', name: 'Mei' }

describe('requester', () => {
  it('recognises Autoplay by its id, not its name', () => {
    expect(isAutoplay(autoplay)).toBe(true)
    expect(isAutoplay({ id: 'u9' })).toBe(false)
  })

  it('names Autoplay in the language shown, and a person as they are', () => {
    expect(requesterName(autoplay)).toBe('自動播放')
    expect(requesterName(mei)).toBe('Mei')
    localeStore.set('en')
    expect(requesterName(autoplay)).toBe('Autoplay')
    expect(playerRequestedBy(autoplay)).toBe('Suggested by Autoplay')
    expect(queueRequestedBy(autoplay)).toBe('Suggested by Autoplay')
    expect(playerRequestedBy(mei)).toBe('Requested by Mei')
  })

  it('words the requester line for Chinese', () => {
    expect(playerRequestedBy(mei)).toBe('Mei 點播')
    expect(playerRequestedBy(autoplay)).toBe('自動播放推薦')
    expect(queueRequestedBy(mei)).toBe('由 Mei 點播')
    expect(queueRequestedBy(autoplay)).toBe('由自動播放推薦')
  })

  it('lets a DJ manage any track and others only theirs and Autoplay\'s', () => {
    const viewer = (dj: boolean) => ({ dj, userId: 'u1' })
    expect(canManageTrack({ requestedBy: { id: 'u2', name: 'X' } }, viewer(true))).toBe(true)
    expect(canManageTrack({ requestedBy: { id: 'u2', name: 'X' } }, viewer(false))).toBe(false)
    expect(canManageTrack({ requestedBy: mei }, viewer(false))).toBe(true)
    expect(canManageTrack({ requestedBy: autoplay }, viewer(false))).toBe(true)
  })
})
