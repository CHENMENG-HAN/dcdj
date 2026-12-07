import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client.ts'
import { useAuth } from './useAuth.ts'

const me = { id: '1', name: 'Mei' }

describe('useAuth', () => {
  it('is authed when the server knows the session', async () => {
    const { result } = renderHook(() => useAuth({ me: vi.fn(async () => me), logout: vi.fn() }))
    expect(result.current.status).toBe('loading')
    await waitFor(() => expect(result.current.status).toBe('authed'))
    expect(result.current.me).toEqual(me)
  })

  it('is anonymous on 401, and an error for anything else', async () => {
    const anon = renderHook(() => useAuth({ me: vi.fn(async () => Promise.reject(new ApiError(401, 'unauthenticated', 'x'))), logout: vi.fn() }))
    await waitFor(() => expect(anon.result.current.status).toBe('anon'))
    const broken = renderHook(() => useAuth({ me: vi.fn(async () => Promise.reject(new ApiError(503, 'failed', 'x'))), logout: vi.fn() }))
    await waitFor(() => expect(broken.result.current.status).toBe('error'))
  })

  it('signs out locally even when the logout request fails', async () => {
    const api = { me: vi.fn(async () => me), logout: vi.fn(async () => Promise.reject(new ApiError(0, 'network', 'x'))) }
    const { result } = renderHook(() => useAuth(api))
    await waitFor(() => expect(result.current.status).toBe('authed'))
    await act(() => result.current.logout())
    expect(result.current.status).toBe('anon')
    expect(result.current.me).toBeUndefined()
  })
})
