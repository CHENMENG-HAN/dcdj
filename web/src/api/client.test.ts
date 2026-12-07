import { describe, expect, it, vi } from 'vitest'
import { localeStore } from '@/lib/locale.ts'
import { ApiError, createApi } from './client.ts'

function fakeFetch(status: number, body?: unknown) {
  return vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }))
}

describe('api client', () => {
  it('sends same-origin credentials and parses JSON', async () => {
    const f = fakeFetch(200, { id: '1', name: 'Mei' })
    const me = await createApi(f).me()
    expect(me).toEqual({ id: '1', name: 'Mei' })
    expect(f).toHaveBeenCalledWith('/api/me', expect.objectContaining({ method: 'GET', credentials: 'same-origin', body: undefined, headers: { 'Accept-Language': 'zh-TW' } }))
  })

  it('treats 204 as success with no body', async () => {
    await expect(createApi(fakeFetch(204)).pause('123')).resolves.toBeUndefined()
  })

  it('posts JSON bodies with a content type, and none for bodiless actions', async () => {
    const f = fakeFetch(204)
    const api = createApi(f)
    await api.seek('123', 5000)
    await api.pause('123')
    expect(f).toHaveBeenNthCalledWith(1, '/api/g/123/seek', expect.objectContaining({ body: '{"positionMs":5000}', headers: { 'Content-Type': 'application/json', 'Accept-Language': 'zh-TW' } }))
    expect(f).toHaveBeenNthCalledWith(2, '/api/g/123/pause', expect.objectContaining({ body: undefined, headers: { 'Accept-Language': 'zh-TW' } }))
  })

  it('maps UI loop modes to the wire enum and rounds seek positions', async () => {
    const f = fakeFetch(204)
    const api = createApi(f)
    await api.setLoop('1', 'queue')
    await api.seek('1', 61_234.7)
    expect(f).toHaveBeenNthCalledWith(1, '/api/g/1/loop', expect.objectContaining({ body: '{"mode":"LOOP_QUEUE"}' }))
    expect(f).toHaveBeenNthCalledWith(2, '/api/g/1/seek', expect.objectContaining({ body: '{"positionMs":61235}' }))
  })

  it('posts the autoplay switch and returns what the server stored', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ autoplay: true }), { status: 200 }))
    const api = createApi(f as unknown as typeof fetch)
    expect(await api.setAutoplay('1', true)).toEqual({ autoplay: true })
    expect(f).toHaveBeenCalledWith('/api/g/1/autoplay', expect.objectContaining({ method: 'POST', body: '{"enabled":true}' }))
  })

  it('sends the track id with a removal when given, and only the position otherwise', async () => {
    const f = fakeFetch(204)
    const api = createApi(f)
    await api.remove('1', 2, 'abc')
    await api.remove('1', 3)
    expect(f).toHaveBeenNthCalledWith(1, '/api/g/1/remove', expect.objectContaining({ body: '{"position":2,"trackId":"abc"}' }))
    expect(f).toHaveBeenNthCalledWith(2, '/api/g/1/remove', expect.objectContaining({ body: '{"position":3}' }))
  })

  it('sends a placement with play only when it is not the default end', async () => {
    const f = fakeFetch(200, {})
    const api = createApi(f)
    await api.play('1', 'q')
    await api.play('1', 'q', 'end')
    await api.play('1', 'q', 'next')
    await api.play('1', 'q', 'now')
    expect(f).toHaveBeenNthCalledWith(1, '/api/g/1/play', expect.objectContaining({ body: '{"query":"q"}' }))
    expect(f).toHaveBeenNthCalledWith(2, '/api/g/1/play', expect.objectContaining({ body: '{"query":"q"}' }))
    expect(f).toHaveBeenNthCalledWith(3, '/api/g/1/play', expect.objectContaining({ body: '{"query":"q","placement":"next"}' }))
    expect(f).toHaveBeenNthCalledWith(4, '/api/g/1/play', expect.objectContaining({ body: '{"query":"q","placement":"now"}' }))
  })

  it('fetches lyrics for a track id and reports wrong ones', async () => {
    const f = vi.fn(async (path: unknown) =>
      path === '/api/g/1/lyrics/report' ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ trackId: 'a b', url: 'https://x.test/a', status: 'none' }), { status: 200 }),
    )
    const api = createApi(f as unknown as typeof fetch)
    expect(await api.lyrics('1', 'a b')).toEqual({ trackId: 'a b', url: 'https://x.test/a', status: 'none' })
    expect(f).toHaveBeenCalledWith('/api/g/1/lyrics?trackId=a%20b', expect.objectContaining({ method: 'GET' }))
    await expect(api.reportLyrics('1', 'a b')).resolves.toBeUndefined()
    expect(f).toHaveBeenLastCalledWith('/api/g/1/lyrics/report', expect.objectContaining({ method: 'POST', body: '{"trackId":"a b"}' }))
  })

  it('surfaces the lyrics error codes', async () => {
    const f = fakeFetch(409, { error: 'track_changed', message: 'x' })
    await expect(createApi(f).lyrics('1', 't')).rejects.toMatchObject({ status: 409, code: 'track_changed' })
  })

  it('clears, undoes a clear, and jumps', async () => {
    const f = vi.fn(async (path: unknown) => {
      if (path === '/api/g/1/jump') return new Response(null, { status: 204 })
      return new Response(JSON.stringify(path === '/api/g/1/clear' ? { cleared: 3, undoToken: 'tok' } : { restored: 3 }), { status: 200 })
    })
    const api = createApi(f as unknown as typeof fetch)
    await expect(api.clear('1')).resolves.toEqual({ cleared: 3, undoToken: 'tok' })
    await expect(api.clearUndo('1', 'tok')).resolves.toEqual({ restored: 3 })
    await api.jump('1', 2, 't2')
    expect(f).toHaveBeenNthCalledWith(1, '/api/g/1/clear', expect.objectContaining({ method: 'POST', body: '{}' }))
    expect(f).toHaveBeenNthCalledWith(2, '/api/g/1/clear/undo', expect.objectContaining({ body: '{"undoToken":"tok"}' }))
    expect(f).toHaveBeenNthCalledWith(3, '/api/g/1/jump', expect.objectContaining({ body: '{"position":2,"trackId":"t2"}' }))
  })

  it('surfaces an expired undo as a 410 with its code', async () => {
    const api = createApi(fakeFetch(410, { error: 'undo_expired', message: 'x' }))
    await expect(api.clearUndo('1', 'tok')).rejects.toMatchObject({ status: 410, code: 'undo_expired' })
  })

  it('posts a move with from, to and the track id when given', async () => {
    const f = fakeFetch(204)
    const api = createApi(f)
    await api.move('1', 3, 1, 'abc')
    await api.move('1', 2, 4)
    expect(f).toHaveBeenNthCalledWith(1, '/api/g/1/move', expect.objectContaining({ method: 'POST', body: '{"from":3,"to":1,"trackId":"abc"}' }))
    expect(f).toHaveBeenNthCalledWith(2, '/api/g/1/move', expect.objectContaining({ body: '{"from":2,"to":4}' }))
  })

  it('url-encodes the search query and the guild id', async () => {
    const f = fakeFetch(200, [])
    await createApi(f).search('1', '祈りの唄 & more')
    expect(f).toHaveBeenCalledWith(`/api/g/1/search?q=${encodeURIComponent('祈りの唄 & more')}`, expect.anything())
  })

  it('rejects with the abort itself, not an ApiError, when the caller cancels', async () => {
    const controller = new AbortController()
    const f = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    )
    const pending = createApi(f as unknown as typeof fetch).search('1', 'x', controller.signal)
    controller.abort()
    const err = await pending.catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ name: 'AbortError' })
    expect(f).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: controller.signal }))
  })

  it('reads Retry-After from a 429 as whole seconds', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: 'rate_limited', message: 'slow down' }), { status: 429, headers: { 'retry-after': '12' } }))
    const err = await createApi(f).search('1', 'x').catch((e: unknown) => e)
    expect(err).toMatchObject({ status: 429, code: 'rate_limited', retryAfterSec: 12 })
    const none = await createApi(fakeFetch(429, { error: 'rate_limited' })).search('1', 'x').catch((e: unknown) => e)
    expect((none as ApiError).retryAfterSec).toBeUndefined()
  })

  it('turns server errors into ApiError with the friendly message and block reason', async () => {
    const err = await createApi(fakeFetch(403, { error: 'blocked', block: 'other-channel', message: '你必須和我在同一個語音頻道' })).skip('1').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 403, code: 'blocked', block: 'other-channel', message: '你必須和我在同一個語音頻道' })
  })

  it('survives non-JSON error bodies (proxy error pages)', async () => {
    const f = vi.fn(async () => new Response('<html>502 Bad Gateway</html>', { status: 502 }))
    const err = await createApi(f).me().catch((e: unknown) => e)
    expect(err).toMatchObject({ status: 502, code: 'failed' })
    expect((err as Error).message).not.toContain('<html>')
  })

  it('reports an unreachable server as a network error', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    const err = await createApi(f as unknown as typeof fetch).me().catch((e: unknown) => e)
    expect(err).toMatchObject({ status: 0, code: 'network' })
  })
})

describe('Accept-Language', () => {
  it('names the active locale on every request, and follows a switch', async () => {
    const f = fakeFetch(204)
    const api = createApi(f)
    await api.pause('1')
    localeStore.set('en')
    await api.pause('1')
    await api.me().catch(() => undefined)
    const sent = f.mock.calls.map((c) => (c as unknown as [string, RequestInit])[1].headers)
    expect(sent[0]).toEqual({ 'Accept-Language': 'zh-TW' })
    expect(sent[1]).toEqual({ 'Accept-Language': 'en' })
    expect(sent[2]).toEqual({ 'Accept-Language': 'en' })
  })

  it('words the client-side fallback errors in the active language', async () => {
    localeStore.set('en')
    const down = vi.fn(async () => {
      throw new TypeError('failed')
    })
    await expect(createApi(down as unknown as typeof fetch).me()).rejects.toThrow('Could not reach the server')
    await expect(createApi(fakeFetch(500, {})).me()).rejects.toThrow('Something went wrong')
  })
})

describe('previous, saved queue and history endpoints', () => {
  it('posts previous, resume and discard with an empty body', async () => {
    const f = fakeFetch(200, { restarted: true })
    const api = createApi(f)
    await expect(api.previous('1')).resolves.toEqual({ restarted: true })
    await api.resumeSaved('1')
    await api.discardSaved('1')
    expect(f).toHaveBeenNthCalledWith(1, '/api/g/1/previous', expect.objectContaining({ method: 'POST', body: '{}' }))
    expect(f).toHaveBeenNthCalledWith(2, '/api/g/1/saved/resume', expect.objectContaining({ body: '{}' }))
    expect(f).toHaveBeenNthCalledWith(3, '/api/g/1/saved/discard', expect.objectContaining({ body: '{}' }))
  })

  it('reads history with scope, cursor and limit in the query', async () => {
    const f = fakeFetch(200, { items: [], nextBefore: null })
    const api = createApi(f)
    await api.history('1', { scope: 'all' })
    await api.history('1', { scope: 'mine', before: 'h 9', limit: 30 })
    expect(f).toHaveBeenNthCalledWith(1, '/api/g/1/history?scope=all', expect.objectContaining({ method: 'GET' }))
    expect(f).toHaveBeenNthCalledWith(2, '/api/g/1/history?scope=mine&before=h+9&limit=30', expect.anything())
  })

  it('replays an entry, sending a placement only when it is not the default end', async () => {
    const f = fakeFetch(200, {})
    const api = createApi(f)
    await api.historyPlay('1', 'e/1')
    await api.historyPlay('1', 'e/1', 'now')
    expect(f).toHaveBeenNthCalledWith(1, '/api/g/1/history/e%2F1/play', expect.objectContaining({ body: '{}' }))
    expect(f).toHaveBeenNthCalledWith(2, '/api/g/1/history/e%2F1/play', expect.objectContaining({ body: '{"placement":"now"}' }))
  })
})
