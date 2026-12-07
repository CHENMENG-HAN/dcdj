import { expect, test } from './fixtures.ts'
import { openGuild, queueSongs, resetBackend } from './helpers.ts'

// Play next / play now, the queue row menu, clearing with undo, and Spotify links, against the fake backend.

const upNext = (page: import('@playwright/test').Page) => page.getByRole('grid', { name: '接下來' }).getByRole('row')

test.beforeEach(async ({ page }) => {
  await resetBackend(page)
  await queueSongs(page, 'c4', 'c2', 'c3', 'c5') // c4 plays; upcoming: Spiral, 祈りの唄, Short test clip
  await openGuild(page)
  await expect(upNext(page)).toHaveCount(3)
})

test('Alt+Enter in search plays the result next; the row menu plays one now', async ({ page }) => {
  await page.getByRole('button', { name: '搜尋歌曲' }).click()
  const palette = page.getByRole('dialog', { name: '搜尋歌曲' })
  const input = palette.getByRole('searchbox')
  await input.fill('lofi jazz')
  await input.press('Enter')
  const results = palette.getByRole('listbox', { name: '搜尋結果' })
  await expect(results.getByRole('option').first()).toContainText('Lofi Jazz Cafe')
  await input.press('Alt+Enter')
  await expect(page.getByText('已插播《Lofi Jazz Cafe - Rainy Night》')).toBeVisible()

  // The row menu (mouse): play the same result now.
  const row = results.getByRole('option').first()
  await row.hover()
  await row.locator('[data-more]').click()
  await page.getByRole('menuitem', { name: '立即播放' }).click()
  await expect(page.getByText('正在播放《Lofi Jazz Cafe - Rainy Night》')).toBeVisible()
  await expect(input).toBeFocused()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  await expect(page.getByRole('region', { name: '播放器' })).toContainText('Lofi Jazz Cafe')
  await expect(upNext(page).first()).toContainText('Lofi Jazz Cafe') // the first "next" is still there
})

test('the queue row menu moves a row to the top and plays a row now', async ({ page }) => {
  const rows = upNext(page)
  await rows.nth(2).hover()
  await rows.nth(2).getByRole('button', { name: /的更多操作$/ }).click()
  await page.getByRole('menuitem', { name: '移到最前面' }).click()
  await expect(rows.nth(0)).toContainText('Short test clip')

  await rows.nth(1).hover()
  await rows.nth(1).getByRole('button', { name: /的更多操作$/ }).click()
  await page.getByRole('menuitem', { name: '立即播放' }).click()
  await expect(page.getByRole('region', { name: '播放器' })).toContainText('Spiral')
  await expect(rows).toHaveCount(2)
})

test('clearing the queue is immediate and can be undone from the toast', async ({ page }) => {
  await page.getByRole('button', { name: '清空佇列' }).click()
  await expect(page.getByText('已清空 3 首')).toBeVisible()
  await expect(rows(page)).toHaveCount(0)
  await page.getByRole('button', { name: '復原' }).click()
  await expect(page.getByText('已復原 3 首')).toBeVisible()
  await expect(rows(page)).toHaveCount(3)
})

function rows(page: import('@playwright/test').Page) {
  return upNext(page)
}

test('a Spotify link shows its card and adds an album', async ({ page }) => {
  await page.getByRole('button', { name: '搜尋歌曲' }).click()
  const palette = page.getByRole('dialog', { name: '搜尋歌曲' })
  const input = palette.getByRole('searchbox')
  await input.fill('https://open.spotify.com/album/1DFixLWuPkv3KT3TnV35m3')
  await expect(palette.getByRole('region', { name: '加入整份專輯或歌單' })).toBeVisible()
  await input.press('Enter')
  await expect(page.getByText(/已加入歌單.*共 6 首/)).toBeVisible()
})
