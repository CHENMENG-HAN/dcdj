import { type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { GUILD, openGuild, queueSongs, resetBackend, settled } from './helpers.ts'

/** Nothing may stick out sideways: the page itself must not scroll horizontally. */
async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    client: document.documentElement.clientWidth,
  }))
  expect(scroll).toBeLessThanOrEqual(client)
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await resetBackend(page)
  // Long titles and several rows are what stress the layout.
  await queueSongs(page, 'c4', 'c6', 'c2', 'c3')
})
test.afterEach(async ({ page }) => {
  await resetBackend(page)
})

test.describe('sidebar', () => {
  const nav = (page: Page) => page.getByRole('navigation', { name: '主要導覽' })

  test('900px wide: a 64px icon rail that keeps accessible names', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 })
    await openGuild(page)
    await settled(page)
    const sidebar = page.locator('aside')
    expect((await sidebar.boundingBox())?.width).toBe(64)
    await expect(nav(page).getByRole('button', { name: /^佇列/ })).toBeVisible()
    await expect(nav(page).getByRole('button', { name: /^搜尋/ })).toBeVisible()
    await expect(sidebar.getByRole('button', { name: 'Dev User' })).toBeVisible()
    // The label stays in the DOM for screen readers but takes no room on the rail.
    const label = nav(page).getByText('佇列', { exact: true })
    expect((await label.boundingBox())?.width ?? 0).toBeLessThanOrEqual(1)
    await expectNoHorizontalOverflow(page)
  })

  test('1280px wide: the full 232px sidebar with its labels', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openGuild(page)
    await settled(page)
    const sidebar = page.locator('aside')
    expect((await sidebar.boundingBox())?.width).toBe(232)
    await expect(nav(page).getByRole('button', { name: /^佇列/ })).toBeVisible()
    await expect(nav(page).getByRole('button', { name: /^搜尋/ })).toBeVisible()
    expect((await nav(page).getByText('佇列', { exact: true }).boundingBox())?.width ?? 0).toBeGreaterThan(8)
    await expect(sidebar.getByText('Dev User')).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })
})

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('the full-screen player opens and closes without a cover transform animation', async ({ page }) => {
    await openGuild(page)
    await page.getByRole('button', { name: '展開全螢幕' }).click()
    const dialog = page.getByRole('dialog', { name: '正在播放' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: 'Lofi Hip Hop Mix - Beats to Relax' })).toBeVisible()
    // No CSS or Web animation may be moving or scaling anything.
    const moving = await page.evaluate(
      () =>
        document.getAnimations().filter((a) => (a.effect as KeyframeEffect | null)?.getKeyframes().some((k) => 'transform' in k || 'scale' in k || 'translate' in k)).length,
    )
    expect(moving).toBe(0)

    await page.getByRole('button', { name: '收合' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('region', { name: '播放器' })).toBeVisible()
    // And again with Escape, to be sure nothing was left half-open.
    await page.getByRole('button', { name: '展開全螢幕' }).click()
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })
})

test.describe('home page rows', () => {
  for (const width of [375, 1280]) {
    test(`${width}px wide: a row scrolls sideways inside itself, never the page`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`/g/${GUILD}`)
      const recent = page.getByRole('region', { name: '最近播過' })
      await expect(recent.getByRole('listitem').first()).toBeVisible()
      await settled(page)
      await expectNoHorizontalOverflow(page)
      const list = recent.getByRole('list')
      const box = (await list.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(await list.evaluate((el) => getComputedStyle(el).overflowX)).toBe('auto')
      expect(await list.evaluate((el) => getComputedStyle(el).scrollSnapType)).toContain('x')
    })
  }

  test('keyboard: Tab goes from card to card and the focused card is scrolled into view', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await page.goto(`/g/${GUILD}`)
    const items = page.getByRole('region', { name: '最近播過' }).getByRole('listitem')
    await expect(items.first()).toBeVisible()
    const count = await items.count()
    expect(count).toBeGreaterThan(2)
    await items.first().getByRole('button').first().focus()
    // Each card is a button followed by its heart and "more" buttons.
    for (let i = 0; i < (count - 1) * 3; i++) await page.keyboard.press('Tab')
    await expect(items.last().getByRole('button').first()).toBeFocused()
    await settled(page)
    // The browser scrolls the focused card into view (it can take a moment to settle).
    await expect
      .poll(() =>
        items.last().evaluate((el) => {
          const row = el.closest('ul')!.getBoundingClientRect()
          const r = el.getBoundingClientRect()
          return r.left >= row.left - 1 && r.right <= row.right + 1
        }),
      )
      .toBe(true)
    await expectNoHorizontalOverflow(page)
  })
})
