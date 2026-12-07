import { expect, test } from './fixtures.ts'
import { GUILD, resetBackend } from './helpers.ts'

// The other specs run in zh-TW (playwright.config.ts). A browser that prefers English gets the English console.
test.use({ locale: 'en-US' })

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await resetBackend(page)
})

test('a browser in English shows the English console, and the menu switches language', async ({ page }) => {
  await page.goto(`/g/${GUILD}/queue`)
  await expect(page.getByRole('region', { name: 'Player' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Queue', level: 1 })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()

  await page.getByRole('button', { name: 'Dev User' }).click()
  await expect(page.getByRole('group', { name: 'Language' })).toBeVisible()
  await page.getByRole('menuitemradio', { name: '繁體中文' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant')
  await expect(page.getByRole('region', { name: '播放器' })).toBeVisible()

  // The choice is remembered: a reload stays in Chinese even though the browser prefers English.
  await page.reload()
  await expect(page.getByRole('region', { name: '播放器' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant')
})
