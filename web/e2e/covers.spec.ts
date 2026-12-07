import { expect, test } from './fixtures.ts'
import { openGuild, queueSongs, resetBackend } from './helpers.ts'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await resetBackend(page)
})
test.afterEach(async ({ page }) => {
  await resetBackend(page)
})

test('the full-screen cover is the large variant, preloaded when the track became current', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (r) => r.url().includes('/api/cover') && asked.push(r.url()))
  await queueSongs(page, 'c1')
  await openGuild(page)
  // Before full screen is ever opened, the large cover is already on its way.
  await expect.poll(() => asked.filter((u) => u.includes('size=large')).length).toBeGreaterThan(0)

  await page.getByRole('button', { name: '展開全螢幕' }).click()
  const dialog = page.getByRole('dialog', { name: '正在播放' })
  const large = dialog.locator('img[src*="size=large"]')
  await expect(large).toHaveCount(1)
  await expect.poll(() => large.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
})
