import { afterEach, describe, expect, it, vi } from 'vitest'
import { entryGuild, forgetLastGuild, readLastGuild, rememberGuild } from './lastGuild.ts'

const guilds = [
  { id: '111111', name: 'A' },
  { id: '222222', name: 'B' },
]

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('entryGuild', () => {
  it('opens the remembered guild when it is still in the list', () => {
    expect(entryGuild(guilds, '222222')).toBe('222222')
  })

  it('shows the picker when there is nothing remembered or the guild is gone', () => {
    expect(entryGuild(guilds, null)).toBeNull()
    expect(entryGuild(guilds, '999999')).toBeNull()
    expect(entryGuild([], '111111')).toBeNull()
  })
})

describe('remembering the guild', () => {
  it('round-trips through localStorage and can be forgotten', () => {
    expect(readLastGuild()).toBeNull()
    rememberGuild('111111')
    expect(readLastGuild()).toBe('111111')
    forgetLastGuild()
    expect(readLastGuild()).toBeNull()
  })

  it('survives a localStorage that throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readLastGuild()).toBeNull()
    expect(() => rememberGuild('111111')).not.toThrow()
    expect(() => forgetLastGuild()).not.toThrow()
  })
})
