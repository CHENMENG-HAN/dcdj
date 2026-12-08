import AxeBuilder from '@axe-core/playwright'
import { type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { openGuild, queueSongs, resetBackend, settled } from './helpers.ts'

// Full-screen background styles (DESIGN.md "Full-screen background effects"): pick one in the personal settings, open the full-screen player and
// see it drawn; Neon keeps the dark scheme under a light theme; reduced motion draws a still frame.

const styles = (page: Page) => page.getByRole('radiogroup', { name: '背景風格' })
/** A style card: its radio input is hidden behind the card, so a pointer (like a person) clicks the card itself. */
const card = (page: Page, name: string) => styles(page).locator('label').filter({ hasText: name })

async function noHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    client: document.documentElement.clientWidth,
  }))
  expect(scroll).toBeLessThanOrEqual(client)
}

/** Open the full-screen player on a playing track. */
async function openFullScreen(page: Page) {
  await queueSongs(page, 'c1')
  await openGuild(page)
  await page.getByRole('button', { name: '展開全螢幕' }).click()
  const dialog = page.getByRole('dialog', { name: '正在播放' })
  await expect(dialog).toBeVisible()
  return dialog
}

/** Whether the background canvas has been drawn on (not all transparent). */
const painted = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-cover-fx] canvas')
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return false
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return true
    return false
  })

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await resetBackend(page)
})
test.afterEach(async ({ page }) => {
  await resetBackend(page)
})

test('a style picked in the settings is what the full-screen player draws', async ({ page }) => {
  await page.goto('/settings/personal')
  await expect(styles(page).getByRole('radio', { name: /^經典/ })).toBeChecked() // the default
  await card(page, '極光').click()
  await expect(styles(page).getByRole('radio', { name: /^極光/ })).toBeChecked()

  const dialog = await openFullScreen(page)
  const bg = dialog.locator('[data-cover-fx]')
  await expect(bg).toHaveAttribute('data-cover-fx', 'aurora')
  await expect(bg).toHaveAttribute('aria-hidden', 'true')
  await expect.poll(() => painted(page)).toBe(true)
  await noHorizontalOverflow(page)
  const box = await bg.boundingBox()
  expect(box?.width).toBeGreaterThan(0)
  // The canvas hangs 10% out of the dialog on every side; that must not make anything scroll.
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
})

test('the choice is saved to the account and follows a reload', async ({ page }) => {
  await page.goto('/settings/personal')
  await card(page, '膠片').click()
  await expect(styles(page).getByRole('radio', { name: /^膠片/ })).toBeChecked()
  await page.evaluate(() => window.localStorage.clear())
  await page.reload()
  await expect(styles(page).getByRole('radio', { name: /^膠片/ })).toBeChecked()
})

test('Classic is the old CSS wash: no canvas, and the sliders are off', async ({ page }) => {
  await page.goto('/settings/personal')
  await card(page, '經典').click()
  await expect(page.getByRole('slider', { name: '強度' })).toBeDisabled()
  await expect(page.getByRole('slider', { name: '速度' })).toBeDisabled()
  const dialog = await openFullScreen(page)
  await expect(dialog.locator('[data-cover-wash]')).toBeVisible()
  await expect(dialog.locator('canvas')).toHaveCount(0)
})

test.describe('Neon under a light theme', () => {
  test.use({ colorScheme: 'light' })

  test('stays dark inside the full-screen player', async ({ page }) => {
    await page.goto('/settings/personal')
    await page.getByRole('radiogroup', { name: '外觀' }).getByRole('radio', { name: '淺色' }).click()
    await card(page, '霓虹').click()
    const dialog = await openFullScreen(page)
    await expect(dialog).toHaveAttribute('data-scheme', 'dark')
    await expect(dialog.locator('[data-cover-fx="neon"]')).toBeVisible()
    // The light theme's dark text would be unreadable here: the title must have taken the dark scheme's light text.
    const title = dialog.getByRole('heading', { level: 2 }).first()
    await settled(page)
    expect(await title.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(237, 237, 240)')
    // The rest of the app is still light.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())).toMatch(/^#(fff|ffffff)$/i)
    await noHorizontalOverflow(page)
    const { violations } = await new AxeBuilder({ page }).analyze()
    expect(violations).toEqual([])
  })
})

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('draws one still frame', async ({ page }) => {
    // Classic (the default) has no canvas: pick a drawn style first.
    await page.goto('/settings/personal')
    await card(page, '液態').click()
    await expect(styles(page).getByRole('radio', { name: /^液態/ })).toBeChecked()
    const dialog = await openFullScreen(page)
    const bg = dialog.locator('[data-cover-fx] [data-fx-style]')
    await expect(bg).toHaveAttribute('data-fx-running', 'false')
    await expect.poll(() => painted(page)).toBe(true)
  })
})

test('the style section has no axe violations', async ({ page }) => {
  await page.goto('/settings/personal')
  await expect(styles(page)).toBeVisible()
  await settled(page)
  // The section only: the settings page has no <main> landmark of its own, which page-level rules would report.
  const { violations } = await new AxeBuilder({ page }).include('section[aria-labelledby]').analyze()
  expect(violations).toEqual([])
})
