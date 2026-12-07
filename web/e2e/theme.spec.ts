import { type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { openGuild, resetBackend, settled } from './helpers.ts'

// The tokens' --bg in each mode (src/styles/tokens.css), as the browser reports a computed color.
const DARK_BG = 'rgb(14, 14, 17)'
const LIGHT_BG = 'rgb(255, 255, 255)'

const html = (page: Page) => page.locator('html')
const bodyBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
const colorScheme = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await resetBackend(page)
})

test.describe('light system', () => {
  test.use({ colorScheme: 'light' })

  test('the toggle forces dark over a light system, and it survives a reload with no flash', async ({ page }) => {
    // Record what <html> says the moment the document is parsed, before any app code could have run.
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        ;(window as unknown as { themeAtDomReady: string | null }).themeAtDomReady = document.documentElement.getAttribute('data-theme')
      })
    })
    await openGuild(page)
    await settled(page)
    await expect(html(page)).not.toHaveAttribute('data-theme')
    expect(await bodyBg(page)).toBe(LIGHT_BG)

    await page.getByRole('button', { name: '切換為深色' }).click()
    await expect(html(page)).toHaveAttribute('data-theme', 'dark')
    expect(await bodyBg(page)).toBe(DARK_BG)
    expect(await colorScheme(page)).toBe('dark')
    // The button now offers the way back.
    await expect(page.getByRole('button', { name: '切換為淺色' })).toBeVisible()

    await page.reload()
    await expect(page.getByRole('region', { name: '播放器' })).toBeVisible()
    await expect(html(page)).toHaveAttribute('data-theme', 'dark')
    expect(await bodyBg(page)).toBe(DARK_BG)
    // The attribute was already there at DOMContentLoaded: theme-init.js ran before first paint.
    expect(await page.evaluate(() => (window as unknown as { themeAtDomReady: string | null }).themeAtDomReady)).toBe('dark')
  })

  test('theme-init.js alone restores the choice, with the whole app script blocked (CSP-safe, before first paint)', async ({ page }) => {
    await openGuild(page)
    await page.getByRole('button', { name: '切換為深色' }).click()
    await expect(html(page)).toHaveAttribute('data-theme', 'dark')
    await page.route('**/assets/*.js', (route) => route.abort())
    const csp: string[] = []
    page.on('console', (m) => m.text().includes('Content Security Policy') && csp.push(m.text()))
    await page.reload()
    await expect(html(page)).toHaveAttribute('data-theme', 'dark')
    expect(await bodyBg(page)).toBe(DARK_BG)
    expect(csp).toEqual([])
  })

  test('the user menu has the appearance radios, and 跟隨系統 returns to the system', async ({ page }) => {
    await openGuild(page)
    await page.getByRole('button', { name: '切換為深色' }).click()
    await expect(html(page)).toHaveAttribute('data-theme', 'dark')

    await page.getByRole('button', { name: 'Dev User' }).click()
    await expect(page.getByRole('group', { name: '外觀' })).toBeVisible()
    const appearance = page.getByRole('group', { name: '外觀' })
    await expect(appearance.getByRole('menuitemradio', { name: '深色' })).toBeChecked()
    await appearance.getByRole('menuitemradio', { name: '跟隨系統' }).click()
    await expect(html(page)).not.toHaveAttribute('data-theme')
    await settled(page)
    expect(await bodyBg(page)).toBe(LIGHT_BG)
  })

  test('the toggle is reachable on the 64px icon rail', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 })
    await openGuild(page)
    const toggle = page.locator('aside').getByRole('button', { name: '切換為深色' })
    await expect(toggle).toBeVisible()
    const box = (await toggle.boundingBox())!
    const rail = (await page.locator('aside').boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(rail.x)
    expect(box.x + box.width).toBeLessThanOrEqual(rail.x + rail.width)
    await toggle.click()
    await expect(html(page)).toHaveAttribute('data-theme', 'dark')
  })
})

test.describe('dark system', () => {
  test.use({ colorScheme: 'dark' })

  test('the toggle forces light over a dark system', async ({ page }) => {
    await openGuild(page)
    await settled(page)
    expect(await bodyBg(page)).toBe(DARK_BG)
    await page.getByRole('button', { name: '切換為淺色' }).click()
    await expect(html(page)).toHaveAttribute('data-theme', 'light')
    expect(await bodyBg(page)).toBe(LIGHT_BG)
    expect(await colorScheme(page)).toBe('light')
    await page.reload()
    await expect(html(page)).toHaveAttribute('data-theme', 'light')
    expect(await bodyBg(page)).toBe(LIGHT_BG)
  })
})
