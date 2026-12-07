import { describe, expect, it } from 'vitest'
import { nextLoop, projectPosition, seekTarget } from './playback.ts'

const anchor = { positionMs: 10_000, paused: false, durationMs: 60_000, receivedAt: 1_000 }

describe('projectPosition', () => {
  it('advances with the browser clock while playing', () => {
    expect(projectPosition(anchor, 1_000)).toBe(10_000)
    expect(projectPosition(anchor, 4_500)).toBe(13_500)
  })

  it('stays put while paused', () => {
    expect(projectPosition({ ...anchor, paused: true }, 99_000)).toBe(10_000)
  })

  it('never runs past the end of the track', () => {
    expect(projectPosition(anchor, 1_000_000)).toBe(60_000)
  })

  it('keeps counting for tracks of unknown length', () => {
    expect(projectPosition({ ...anchor, durationMs: 0 }, 1_001_000)).toBe(1_010_000)
  })

  it('never goes backwards if the clock is adjusted', () => {
    expect(projectPosition(anchor, 500)).toBe(10_000)
  })
})

describe('loop cycling', () => {
  it('goes off -> track -> queue -> off', () => {
    expect(nextLoop('off')).toBe('track')
    expect(nextLoop('track')).toBe('queue')
    expect(nextLoop('queue')).toBe('off')
  })
})

describe('seekTarget', () => {
  it('keeps seeks within the track', () => {
    expect(seekTarget(5_000, -10_000, 60_000)).toBe(0)
    expect(seekTarget(55_000, 10_000, 60_000)).toBe(60_000)
    expect(seekTarget(55_000, 10_000, 0)).toBe(65_000)
  })
})
