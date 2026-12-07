import { type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { del, GUILD, openHome, post, resetBackend, setVoice } from './helpers.ts'

// The radio (M24) against the fake backend: it runs the bot's real Radio with bot/stations.example.json, whose
// playlists resolve to the fake catalog. Stopping (resetBackend) turns the radio off again.

test.beforeEach(async ({ page }) => {
  await resetBackend(page)
})

const radioRow = (page: Page) => page.getByRole('region', { name: '電台' })
const playerBar = (page: Page) => page.getByRole('region', { name: '播放器' })

test('a station card starts the radio: a radio track plays and the on-air capsule replaces autoplay', async ({ page }) => {
  await openHome(page)
  await radioRow(page).getByRole('button', { name: /^Lo-fi/ }).click()

  const capsule = playerBar(page).getByRole('button', { name: /^電台:Lo-fi/ })
  await expect(capsule).toBeVisible()
  await expect(playerBar(page).getByRole('button', { name: '自動播放' })).toHaveCount(0)
  await expect(playerBar(page)).not.toContainText('電台・Lo-fi') // the capsule already names the station
  await expect(radioRow(page).getByRole('button', { name: /^Lo-fi/ })).toHaveAttribute('aria-pressed', 'true')

  // The radio keeps one track waiting behind the one playing (the virtual tail).
  await expect.poll(async () => ((await (await page.request.get(`/api/g/${GUILD}`)).json()) as { state: { queue: unknown[] } }).state.queue.length).toBe(1)
})

test('the capsule switches station and turns the radio off; the song playing goes on', async ({ page }) => {
  await openHome(page)
  await radioRow(page).getByRole('button', { name: /^Lo-fi/ }).click()
  await playerBar(page).getByRole('button', { name: /^電台:Lo-fi/ }).click()
  await page.getByRole('menuitemradio', { name: /動漫/ }).click()
  await expect(playerBar(page).getByRole('button', { name: /^電台:動漫/ })).toBeVisible()
  await expect(radioRow(page).getByRole('button', { name: /^動漫/ })).toHaveAttribute('aria-pressed', 'true')

  await playerBar(page).getByRole('button', { name: /^電台:動漫/ }).click()
  await page.getByRole('menuitemradio', { name: '關閉電台' }).click()
  await expect(playerBar(page).getByRole('button', { name: '選擇電台' })).toBeVisible()
  await expect(playerBar(page).getByRole('button', { name: '自動播放' })).toBeVisible()
  await expect(playerBar(page).getByRole('button', { name: '暫停' })).toBeVisible() // still playing
})

test('without being in voice the radio cannot be started, and the API refuses unknown stations', async ({ page }) => {
  await setVoice(page.request, 'none')
  await openHome(page)
  await expect(radioRow(page).getByRole('button', { name: /^Lo-fi/ })).toHaveAttribute('aria-disabled', 'true')
  await expect(playerBar(page).getByRole('button', { name: '選擇電台' })).toBeDisabled()
  await setVoice(page.request, 'same')

  const res = await page.request.put(`/api/g/${GUILD}/radio`, { headers: { origin: new URL(page.url()).origin }, data: { stationId: 'nope' } })
  expect(res.status()).toBe(404)
  expect((await del(page, `/api/g/${GUILD}/radio`)).status()).toBe(204)
  expect((await post(page, `/api/g/${GUILD}/stop`)).ok()).toBe(true)
})
