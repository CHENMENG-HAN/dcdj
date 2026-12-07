import path from 'node:path'
import { expect, type APIRequestContext, type Page } from '@playwright/test'

export const GUILD = '111111111111111111'

/** Where auth.setup.ts saves the signed-in session. */
export const STORAGE_STATE = path.join(import.meta.dirname, '.auth', 'state.json')

export type VoiceMode = 'same' | 'idle' | 'other' | 'none'

/** Switch the fake backend's simulated voice state (a route that only exists on the fake backend). */
export async function setVoice(request: APIRequestContext, mode: VoiceMode) {
  expect((await request.get(`/dev/voice?mode=${mode}`)).ok()).toBe(true)
}

/**
 * POST to the bot's API as the signed-in user. State-changing requests need an Origin header equal to the backend's
 * public URL, which differs per worker: take it from the page, or from the worker's own backend before any navigation.
 */
export async function post(page: Page, path: string, data?: unknown) {
  const current = page.url()
  const origin = current.startsWith('http') ? new URL(current).origin : process.env.E2E_BACKEND_URL
  expect(origin, 'no page origin and no worker backend').toBeTruthy()
  return page.request.post(path, { headers: { origin: origin! }, data })
}

/** DELETE as the signed-in user (same Origin rule as `post`). */
export async function del(page: Page, path: string) {
  const current = page.url()
  const origin = current.startsWith('http') ? new URL(current).origin : process.env.E2E_BACKEND_URL
  expect(origin, 'no page origin and no worker backend').toBeTruthy()
  return page.request.delete(path, { headers: { origin: origin! } })
}

const DEFAULT_PREFS = {
  theme: 'system',
  locale: 'system',
  upNextOpen: false,
  fxStyle: 'classic',
  fxIntensity: 80,
  fxSpeed: 100,
  homeOrder: ['radio', 'favorites', 'shared', 'mine', 'charts', 'recent'],
  homeHidden: [],
} as const

/** Back to a known state: the bot is in the user's voice channel, nothing playing, empty queue, default preferences (they are saved on the account, so one spec's choice would otherwise reach the next). */
export async function resetBackend(page: Page) {
  await setVoice(page.request, 'same')
  const current = page.url()
  const origin = current.startsWith('http') ? new URL(current).origin : process.env.E2E_BACKEND_URL
  const meRes = await page.request.get('/api/me')
  const me = meRes.ok() ? ((await meRes.json()) as { prefs?: Record<string, unknown> }) : undefined
  const dirty =
    !me?.prefs ||
    (Object.keys(DEFAULT_PREFS) as (keyof typeof DEFAULT_PREFS)[]).some(
      (k) => JSON.stringify(me.prefs![k]) !== JSON.stringify(DEFAULT_PREFS[k]),
    )
  if (dirty) {
    const prefs = await page.request.put('/api/me/prefs', { headers: { origin: origin! }, data: DEFAULT_PREFS })
    expect(prefs.ok()).toBe(true)
  }
  // A quiz game would refuse the stop (it owns the player).
  expect((await page.request.get('/dev/quiz?action=end')).ok()).toBe(true)
  const res = await post(page, `/api/g/${GUILD}/stop`)
  expect(res.ok()).toBe(true)
}

/** Queue songs of the fake catalog (c1..c12) the way the bot's /play would. */
export async function queueSongs(page: Page, ...ids: string[]) {
  for (const id of ids) {
    const res = await post(page, `/api/g/${GUILD}/play`, { query: `https://example.test/${id}` })
    expect(res.ok()).toBe(true)
  }
}

/** Open the server's queue page directly and wait until the live session is ready. */
export async function openGuild(page: Page) {
  await page.goto(`/g/${GUILD}/queue`)
  await expect(page.getByRole('region', { name: '播放器' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '佇列', level: 1 })).toBeVisible()
}

/** Open the server's home page directly and wait until the live session is ready. */
export async function openHome(page: Page) {
  await page.goto(`/g/${GUILD}`)
  await expect(page.getByRole('region', { name: '播放器' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '首頁', level: 1 })).toBeVisible()
}

/** Wait until nothing finite is animating, so measurements (contrast, geometry) see the settled page. */
export async function settled(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity && a.playState === 'running').length,
      ),
    )
    .toBe(0)
}
