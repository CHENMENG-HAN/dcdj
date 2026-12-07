import AxeBuilder from '@axe-core/playwright'
import { type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { openGuild, openHome, queueSongs, resetBackend, setVoice, settled } from './helpers.ts'

/**
 * axe-core against the built app, in both color schemes. Every rule axe ships runs, with no
 * exclusions: a violation is a bug in the app. Kept apart from the flow tests so a failure here
 * reads as "this screen has this problem".
 */
async function expectNoViolations(page: Page) {
  await settled(page)
  const { violations } = await new AxeBuilder({ page }).analyze()
  const report = violations.map(
    (v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.map((n) => `    ${n.target.join(' ')}\n    ${n.html.slice(0, 400)}\n    ${n.failureSummary?.replace(/\n/g, '\n    ')}`).join('\n')}`,
  )
  expect(report, report.join('\n')).toEqual([])
}

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`axe, ${colorScheme} scheme`, () => {
    test.use({ colorScheme })

    test.describe('signed out', () => {
      test.use({ storageState: { cookies: [], origins: [] } })

      test('login screen', async ({ page }) => {
        await page.goto('/')
        await expect(page.getByRole('link', { name: '使用 Discord 登入' })).toBeVisible()
        await expectNoViolations(page)
      })
    })

    test('guild picker', async ({ page }) => {
      await page.goto('/')
      await expect(page.getByRole('heading', { name: '選擇伺服器' })).toBeVisible()
      await expect(page.getByRole('link', { name: /Lab 實驗室/ })).toBeVisible()
      await expectNoViolations(page)
    })

    test.describe('in a server', () => {
      test.beforeEach(async ({ page }) => {
        await page.goto('/') // anywhere on the origin; the API helpers use the session cookie
        await resetBackend(page)
      })
      test.afterEach(async ({ page }) => {
        await resetBackend(page)
      })

      test('home with all its rows, and a shared playlist', async ({ page }) => {
        await queueSongs(page, 'c4')
        await openHome(page)
        await expect(page.getByRole('region', { name: '伺服器的公開歌單' })).toBeVisible()
        await expect(page.getByRole('region', { name: '最近播過' })).toBeVisible()
        await expectNoViolations(page)
        await page.getByRole('region', { name: '伺服器的公開歌單' }).getByRole('button', { name: /^深夜 Chill/ }).click()
        await expect(page.getByRole('grid', { name: '《深夜 Chill》的歌曲' })).toBeVisible()
        await expectNoViolations(page)
      })

      test('the sharing dialog', async ({ page }) => {
        await openGuild(page)
        await page.keyboard.press('g')
        await page.keyboard.press('p')
        await page.getByRole('button', { name: '《Lofi 收藏》的更多操作' }).click()
        await page.getByRole('menuitem', { name: '公開設定…' }).click()
        await expect(page.getByRole('dialog', { name: /公開設定/ })).toBeVisible()
        await expectNoViolations(page)
      })

      test('queue, empty', async ({ page }) => {
        await openGuild(page)
        await expect(page.getByText('接下來沒有歌曲').first()).toBeVisible()
        await expectNoViolations(page)
      })

      test('queue with tracks', async ({ page }) => {
        await queueSongs(page, 'c4', 'c2', 'c3', 'c6')
        await openGuild(page)
        await expect(page.getByRole('grid', { name: '接下來' }).getByRole('row')).toHaveCount(3)
        await expectNoViolations(page)
      })

      test('charts page: songs and requesters', async ({ page }) => {
        await openGuild(page)
        await page.keyboard.press('g')
        await page.keyboard.press('c')
        const songs = page.getByRole('grid', { name: '歌曲排行' })
        await expect(songs.getByRole('row').first()).toBeVisible()
        await expectNoViolations(page)
        await page.getByRole('radio', { name: '點歌者' }).click()
        await expect(page.getByRole('list', { name: '點歌者排行' }).getByRole('listitem').first()).toBeVisible()
        await expectNoViolations(page)
      })

      test('playlists page, a playlist and the add-to-playlist submenu', async ({ page }) => {
        await queueSongs(page, 'c4')
        await openGuild(page)
        await page.keyboard.press('g')
        await page.keyboard.press('p')
        const cards = page.getByRole('list', { name: '歌單' })
        await expect(cards.getByRole('button', { name: /^Lofi 收藏/ })).toBeVisible()
        await expectNoViolations(page)
        await cards.getByRole('button', { name: /^Lofi 收藏/ }).click()
        await expect(page.getByRole('grid', { name: '《Lofi 收藏》的歌曲' }).getByRole('row')).toHaveCount(6)
        await expectNoViolations(page)
        // The queue's now-playing menu with the playlists open beside it.
        await page.getByRole('navigation').getByRole('button', { name: /^佇列/ }).click()
        await page.getByRole('button', { name: '正在播放的更多操作' }).click()
        await page.getByRole('menuitem', { name: '加入歌單' }).click()
        await expect(page.getByRole('menuitem', { name: '新增歌單…' })).toBeVisible()
        await expectNoViolations(page)
      })

      test('favorites page', async ({ page }) => {
        await openGuild(page)
        await page.keyboard.press('g')
        await page.keyboard.press('f')
        await expect(page.getByRole('grid', { name: '喜歡的歌曲' }).getByRole('row')).toHaveCount(3)
        await expectNoViolations(page)
      })

      test('search page with results', async ({ page }) => {
        await openGuild(page)
        await page.keyboard.press('g')
        await page.keyboard.press('s')
        await page.getByRole('searchbox').fill('lofi')
        await expect(page.getByRole('listbox', { name: '搜尋結果' }).getByRole('option')).toHaveCount(7)
        await expectNoViolations(page)
      })

      test('command palette with results', async ({ page }) => {
        await queueSongs(page, 'c4')
        await openGuild(page)
        await page.keyboard.press('/')
        const palette = page.getByRole('dialog', { name: '搜尋歌曲' })
        await palette.getByRole('searchbox').fill('lofi')
        await expect(palette.getByRole('option')).toHaveCount(7)
        await expectNoViolations(page)
      })

      test('full-screen player', async ({ page }) => {
        await queueSongs(page, 'c4', 'c2', 'c3')
        await openGuild(page)
        await page.getByRole('button', { name: '展開全螢幕' }).click()
        await expect(page.getByRole('dialog', { name: '正在播放' })).toBeVisible()
        await expectNoViolations(page)
      })

      test('help panel', async ({ page }) => {
        await openGuild(page)
        await page.keyboard.press('?')
        await expect(page.getByRole('dialog', { name: '快捷鍵' })).toBeVisible()
        await expectNoViolations(page)
      })

      test('permission banner (not in the voice channel)', async ({ page }) => {
        await queueSongs(page, 'c4', 'c2')
        await setVoice(page.request, 'none')
        await openGuild(page)
        await expect(page.getByText('加入語音頻道才能控制播放')).toBeVisible()
        await expectNoViolations(page)
      })
    })
  })
}
