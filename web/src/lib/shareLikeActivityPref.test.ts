import { renderHook, act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePrefs } from '@/hooks/usePrefs.ts'
import { setPrefsApi, startPrefsSync, stopPrefsSync } from '@/lib/prefsSync.ts'
import { toast } from '@/ui/Toast.tsx'
import { readShareLikeActivity, rememberShareLikeActivity, resetShareLikeActivityStore, subscribeShareLikeActivity } from './shareLikeActivityPref.ts'

vi.mock('@/ui/Toast.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/Toast.tsx')>()),
  toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() },
}))

describe('shareLikeActivityPref', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetShareLikeActivityStore()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    stopPrefsSync()
    vi.restoreAllMocks()
  })

  it('defaults to true, persists to localStorage, and notifies subscribers', () => {
    expect(readShareLikeActivity()).toBe(true)
    const listener = vi.fn()
    const unsub = subscribeShareLikeActivity(listener)
    rememberShareLikeActivity(false)
    expect(readShareLikeActivity()).toBe(false)
    expect(window.localStorage.getItem('dcdj:share-like-activity')).toBe('false')
    expect(listener).toHaveBeenCalledTimes(1)
    unsub()
  })

  it('falls back to memory when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readShareLikeActivity()).toBe(true)
    rememberShareLikeActivity(false)
    expect(readShareLikeActivity()).toBe(false)
  })

  it('syncs from server when present, ignores undefined on older servers, and supports optimistic update + revert', async () => {
    const putPrefs = vi.fn(async () => undefined)
    setPrefsApi({ putPrefs })

    startPrefsSync({ theme: 'system', locale: 'zh-TW', upNextOpen: false, shareLikeActivity: false })
    expect(readShareLikeActivity()).toBe(false)

    // Older server without shareLikeActivity leaves local value untouched.
    startPrefsSync({ theme: 'system', locale: 'zh-TW', upNextOpen: false })
    expect(readShareLikeActivity()).toBe(false)

    const { result } = renderHook(() => usePrefs())
    expect(result.current.shareLikeActivity).toBe(false)

    act(() => result.current.setShareLikeActivity(true))
    expect(result.current.shareLikeActivity).toBe(true)
    expect(putPrefs).toHaveBeenCalledWith({ shareLikeActivity: true })

    let rejectSave!: (e: Error) => void
    putPrefs.mockImplementationOnce(() => new Promise((_, rej) => (rejectSave = rej)))
    act(() => result.current.setShareLikeActivity(false))
    expect(result.current.shareLikeActivity).toBe(false)

    await act(async () => {
      rejectSave(new Error('network'))
      await Promise.resolve()
    })
    expect(result.current.shareLikeActivity).toBe(true)
    expect(toast.error).toHaveBeenCalled()
  })
})
