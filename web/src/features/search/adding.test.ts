import { describe, expect, it, vi } from 'vitest'
import type { PlayResult } from '@/api/client.ts'
import { track } from '@/test/fixtures.ts'
import { addedMessage, addSequentially } from './adding.ts'

const result = (over: Partial<PlayResult> = {}): PlayResult => ({ track: track(1, { title: 'Spiral' }), position: 2, added: 1, skipped: 0, ...over })

describe('addedMessage', () => {
  it('names a single track', () => {
    expect(addedMessage(result())).toBe('已加入《Spiral》')
  })

  it('reports a playlist with its size, and the skipped part only when something was skipped', () => {
    expect(addedMessage(result({ playlistTitle: 'Night drive', added: 12, skipped: 3 }))).toBe('已加入歌單《Night drive》共 12 首,略過 3 首')
    expect(addedMessage(result({ playlistTitle: 'Night drive', added: 12, skipped: 0 }))).toBe('已加入歌單《Night drive》共 12 首')
  })

  it('treats several tracks without a playlist title as a playlist, named after the first track', () => {
    expect(addedMessage(result({ added: 4, playlistTitle: '' }))).toBe('已加入歌單《Spiral》共 4 首')
  })

  it('still reports a one-track playlist as a playlist', () => {
    expect(addedMessage(result({ playlistTitle: 'Single', added: 1 }))).toBe('已加入歌單《Single》共 1 首')
  })
})

describe('addSequentially', () => {
  it('adds in order, one at a time', async () => {
    const order: string[] = []
    let running = 0
    const add = vi.fn(async (id: string) => {
      running++
      expect(running).toBe(1)
      await Promise.resolve()
      order.push(id)
      running--
      return true
    })
    expect(await addSequentially(['a', 'b', 'c'], add)).toEqual({ added: ['a', 'b', 'c'] })
    expect(order).toEqual(['a', 'b', 'c'])
  })

  it('stops at the first failure and reports it, without trying the rest', async () => {
    const add = vi.fn(async (id: string) => id !== 'b')
    expect(await addSequentially(['a', 'b', 'c', 'd'], add)).toEqual({ added: ['a'], failed: 'b' })
    expect(add).toHaveBeenCalledTimes(2)
  })

  it('handles an empty list', async () => {
    expect(await addSequentially([], vi.fn())).toEqual({ added: [] })
  })
})
