import { expect, test } from './fixtures.ts'
import { del, GUILD, openGuild, openHome, post, queueSongs, resetBackend, setVoice } from './helpers.ts'

const SEEDED_FAVORITES = [
  { title: 'Horimiya OP Full / 『Yoh Kamiyama - Iro Kousui』/【AMV Lyrics】', url: 'https://example.test/c1', durationMs: 288_000, thumbnailUrl: 'https://i.ytimg.com/vi/c1/mqdefault.jpg' },
  { title: 'Lofi Hip Hop Mix - Beats to Relax', url: 'https://example.test/c4', durationMs: 45_000, thumbnailUrl: 'https://i.ytimg.com/vi/c4/mqdefault.jpg' },
  { title: 'Lofi Hip Hop Radio - Study Beats', url: 'https://example.test/c7', durationMs: 187_000, thumbnailUrl: 'https://i.ytimg.com/vi/c7/mqdefault.jpg' },
]

test.beforeEach(async ({ page }) => {
  await resetBackend(page)
})

test.afterEach(async ({ page }) => {
  await page.request.get('/dev/shared-favorites?shared=0')
  await page.request.put('/api/favorites/shares', {
    headers: { origin: new URL(page.url() || 'http://127.0.0.1:5173').origin, 'content-type': 'application/json' },
    data: JSON.stringify({ guildIds: [] }),
  })
  const res = await page.request.get('/api/favorites')
  if (res.ok()) {
    const data = (await res.json()) as { tracks: { url: string }[] }
    for (const t of data.tracks) {
      await post(page, '/api/favorites/remove', { url: t.url })
    }
    for (const t of SEEDED_FAVORITES) {
      await post(page, '/api/favorites', t)
    }
  }
  await post(page, `/api/g/${GUILD}/stop`)
  await setVoice(page.request, 'same')
})

test('navigates via sidebar, G F shortcut, Home row, Home My Playlists pinned card, and pinned Playlists card with seeded newest-first order', async ({ page }) => {
  await openHome(page)
  const favRow = page.getByRole('region', { name: '喜歡的歌曲' })
  await expect(favRow).toBeVisible()
  await expect(favRow.getByRole('listitem').first()).toContainText('Lofi Hip Hop Radio - Study Beats')

  // Home "我的歌單" row also pins "喜歡的歌曲" as its first card
  const mineRow = page.getByRole('region', { name: '我的歌單' })
  await expect(mineRow).toBeVisible()
  await expect(mineRow.getByRole('listitem').first()).toContainText('喜歡的歌曲')
  await mineRow.getByRole('listitem').first().getByRole('button', { name: /^喜歡的歌曲/ }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/favorites$`))

  await openHome(page)
  await favRow.getByRole('button', { name: '查看全部喜歡的歌曲' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/favorites$`))
  const grid = page.getByRole('grid', { name: '喜歡的歌曲' })
  const rows = grid.getByRole('row')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('Lofi Hip Hop Radio - Study Beats')
  await expect(rows.nth(1)).toContainText('Lofi Hip Hop Mix - Beats to Relax')
  await expect(rows.nth(2)).toContainText('Horimiya OP Full')

  // Sidebar Playlists has pinned card at top -> clicking navigates back to favorites
  await page.getByRole('navigation').getByRole('button', { name: '歌單' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/playlists$`))
  const cards = page.getByRole('list', { name: '歌單' }).getByRole('listitem')
  await expect(cards.first()).toContainText('喜歡的歌曲')
  await cards.first().getByRole('button', { name: /^喜歡的歌曲/ }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/favorites$`))

  // G F shortcut from Queue opens Favorites, and ? lists G F
  await openGuild(page)
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: '快捷鍵' }).getByText('G F')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('g')
  await page.keyboard.press('f')
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/favorites$`))
  await expect(page.getByRole('navigation').getByRole('button', { name: '喜歡的歌曲' })).toHaveAttribute('aria-current', 'page')
})

test('likes from Search and syncs across PlayerBar and FavoritesPage with Undo restore', async ({ page }) => {
  await queueSongs(page, 'c2')
  await openGuild(page)

  // PlayerBar heart starts unpressed for c2, then press to like
  const playerRegion = page.getByRole('region', { name: '播放器' })
  const barHeart = playerRegion.getByRole('button', { name: /^(喜歡|取消喜歡)《.*Spiral/ })
  await expect(barHeart).toHaveAttribute('aria-pressed', 'false')
  await barHeart.click()
  await expect(barHeart).toHaveAttribute('aria-pressed', 'true')

  // Search shows c2 as already liked
  await page.keyboard.press('g')
  await page.keyboard.press('s')
  await page.getByRole('searchbox').fill('Spiral')
  const option = page.getByRole('option', { name: /Spiral/ })
  await expect(option).toBeVisible()
  await expect(option.locator('[data-like]')).toHaveAttribute('data-like', 'true')

  // Favorites page shows c2 at the top (4 songs), remove it and restore via Undo toast
  await page.getByRole('navigation').getByRole('button', { name: '喜歡的歌曲' }).click()
  const grid = page.getByRole('grid', { name: '喜歡的歌曲' })
  await expect(grid.getByRole('row')).toHaveCount(4)
  await grid.getByRole('button', { name: /取消喜歡《.*Spiral.*》/ }).click()
  await expect(grid.getByRole('row')).toHaveCount(3)

  await page.getByRole('button', { name: '復原' }).click()
  await expect(grid.getByRole('row')).toHaveCount(4)
})

test('queues all liked songs', async ({ page }) => {
  await openGuild(page)
  await page.getByRole('navigation').getByRole('button', { name: '喜歡的歌曲' }).click()
  await expect(page.getByRole('grid', { name: '喜歡的歌曲' }).getByRole('row')).toHaveCount(3)

  await page.getByRole('button', { name: '加入佇列' }).click()
  await page.getByRole('navigation').getByRole('button', { name: /^佇列/ }).click()
  await expect(page.getByRole('region', { name: '正在播放' })).toContainText('Lofi Hip Hop Radio - Study Beats')
  const upcoming = page.getByRole('grid', { name: '接下來' }).getByRole('row')
  await expect(upcoming).toHaveCount(2)
  await expect(upcoming.nth(0)).toContainText('Lofi Hip Hop Mix - Beats to Relax')
  await expect(upcoming.nth(1)).toContainText('Horimiya OP Full')
})

test('allows liking/unliking in read-only voice state while playback controls stay disabled', async ({ page }) => {
  await setVoice(page.request, 'none')
  await openGuild(page)
  await page.getByRole('navigation').getByRole('button', { name: '喜歡的歌曲' }).click()

  await expect(page.getByRole('main').getByText('加入語音頻道才能控制播放')).toBeVisible()
  await expect(page.getByRole('button', { name: '加入佇列' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '隨機加入' })).toBeDisabled()

  const grid = page.getByRole('grid', { name: '喜歡的歌曲' })
  await expect(grid.getByRole('row')).toHaveCount(3)
  await grid.getByRole('button', { name: '取消喜歡《Lofi Hip Hop Radio - Study Beats》' }).click()
  await expect(grid.getByRole('row')).toHaveCount(2)

  await page.reload()
  await expect(page.getByRole('grid', { name: '喜歡的歌曲' }).getByRole('row')).toHaveCount(2)
})

test('shares own liked songs to server and views, plays, and copies another member’s shared liked songs', async ({ page }) => {
  // 1. Share own liked songs to Lab 實驗室 from FavoritesPage
  await openGuild(page)
  await page.getByRole('navigation').getByRole('button', { name: '喜歡的歌曲' }).click()
  await page.getByRole('button', { name: '喜歡的歌曲的更多操作' }).click()
  await page.getByRole('menuitem', { name: '公開設定…' }).click()
  const dialog = page.getByRole('dialog', { name: /公開設定/ })
  await dialog.getByText('Lab 實驗室', { exact: true }).click()
  await expect(dialog.getByRole('checkbox', { name: 'Lab 實驗室' })).toBeChecked()
  await dialog.getByRole('button', { name: '儲存' }).click()
  await expect(page.getByText('公開到:Lab 實驗室')).toBeVisible()

  // 2. Home "伺服器的公開歌單" shows own shared "喜歡的歌曲", clicking redirects to /favorites
  await page.getByRole('navigation').getByRole('button', { name: '首頁' }).click()
  const sharedRow = page.getByRole('region', { name: '伺服器的公開歌單' })
  const ownSharedFavCard = sharedRow.getByRole('button', { name: /^喜歡的歌曲.*Dev User/ })
  await expect(ownSharedFavCard).toBeVisible()
  await ownSharedFavCard.click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/favorites$`))

  // Unshare own liked songs
  await page.getByRole('button', { name: '喜歡的歌曲的更多操作' }).click()
  await page.getByRole('menuitem', { name: '公開設定…' }).click()
  await dialog.getByText('Lab 實驗室', { exact: true }).click()
  await expect(dialog.getByRole('checkbox', { name: 'Lab 實驗室' })).not.toBeChecked()
  await dialog.getByRole('button', { name: '儲存' }).click()
  await expect(page.getByText('公開到:Lab 實驗室')).toBeHidden()

  // 3. Enable Aiko sharing her liked songs and open from Home
  await page.request.get('/dev/shared-favorites?shared=1')
  await openHome(page)
  const aikoFavCard = page.getByRole('region', { name: '伺服器的公開歌單' }).getByRole('button', { name: /^喜歡的歌曲.*Aiko 愛子/ })
  await expect(aikoFavCard).toBeVisible()
  await aikoFavCard.click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/shared/fav:100000000000000002$`))

  const rows = page.getByRole('grid', { name: '《喜歡的歌曲》的歌曲' }).getByRole('row')
  await expect(rows).toHaveCount(2)

  // Copy to own playlists and clean up the copied playlist
  await page.getByRole('button', { name: '歌單的更多操作' }).click()
  await page.getByRole('menuitem', { name: '複製到我的歌單' }).click()
  await expect(page.getByText('已複製到我的歌單')).toBeVisible()
  const pls = (await (await page.request.get('/api/playlists')).json()) as { playlists: { id: string; name: string }[] }
  const copied = pls.playlists.find((p) => p.name === 'Aiko 愛子 的喜歡的歌曲')
  expect(copied).toBeDefined()
  if (copied) await del(page, `/api/playlists/${copied.id}`)
})
