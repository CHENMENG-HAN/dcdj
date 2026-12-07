import { type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { del, GUILD, openGuild, openHome, post, resetBackend } from './helpers.ts'

// The home page and public playlists (M14), against the fake backend: it seeds, in the Lab server, "深夜 Chill" and
// "Aiko 的通勤歌單" (shared by Aiko), the Dev User's own "Lofi 收藏" (shared there) and "動漫 OP", and four recently played songs.
// Playlists are not reset with the queue, so what a test makes it also removes.

test.beforeEach(async ({ page }) => {
  await resetBackend(page)
})

const unique = (label: string) => `${label} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
const sharedRow = (page: Page) => page.getByRole('region', { name: '伺服器的公開歌單' })
const mineRow = (page: Page) => page.getByRole('region', { name: '我的歌單' })
const recentRow = (page: Page) => page.getByRole('region', { name: '最近播過' })

test('the home page shows the rows in order, with the shared playlists, mine and what played lately', async ({ page }) => {
  await openHome(page)
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}$`))
  await expect(page.getByRole('navigation').getByRole('button', { name: '首頁' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('navigation').getByRole('button').first()).toHaveText('首頁')

  await expect(sharedRow(page)).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['電台', '喜歡的歌曲', '伺服器的公開歌單', '我的歌單', '本週熱門', '最近播過'])

  for (const name of ['深夜 Chill', 'Aiko 的通勤歌單']) await expect(sharedRow(page).getByRole('button', { name: new RegExp(`^${name}`) })).toContainText('Aiko 愛子')
  await expect(sharedRow(page).getByRole('button', { name: /^Lofi 收藏/ })).toBeVisible()
  await expect(sharedRow(page).getByRole('img', { name: '公開到 1 個伺服器' })).toHaveCount(0) // the globe is for the owner's own cards
  await expect(mineRow(page).getByRole('button', { name: /^Lofi 收藏/ })).toBeVisible()
  await expect(mineRow(page).getByRole('button', { name: /^動漫 OP/ })).toBeVisible()
  await expect(mineRow(page).getByRole('img', { name: '公開到 1 個伺服器' })).toHaveCount(1)

  await expect(recentRow(page).getByRole('listitem').first()).toBeVisible()
  expect(await recentRow(page).getByRole('listitem').count()).toBeGreaterThanOrEqual(4)

  // "See all" goes to the full pages.
  await mineRow(page).getByRole('button', { name: '查看全部我的歌單' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/playlists$`))
  await page.goBack()
  await recentRow(page).getByRole('button', { name: '查看全部最近播過' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/history$`))
})

test('G then O goes home from the queue', async ({ page }) => {
  await openGuild(page)
  await page.keyboard.press('g')
  await page.keyboard.press('o')
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}$`))
  await expect(page.getByRole('heading', { name: '首頁', level: 1 })).toBeVisible()
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: '快捷鍵' }).getByText('G O')).toBeVisible()
})

test('pressing a recently played song adds it to the queue, and it starts playing', async ({ page }) => {
  await openHome(page)
  const home = (await (await page.request.get(`/api/g/${GUILD}/home`)).json()) as { recent: { title: string }[] }
  const title = home.recent[0]!.title
  const card = recentRow(page).getByRole('button', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })
  await card.first().click()
  await expect(page.getByText(`已加入《${title}》`).first()).toBeVisible()
  await expect(page.getByRole('region', { name: '播放器' })).toContainText(title)
  // The card's menu has the other ways to add it.
  const menu = recentRow(page).getByRole('button', { name: `《${title}》的更多加入方式` })
  await menu.click()
  await expect(page.getByRole('menuitem')).toHaveText(['加入佇列', '插播', '立即播放', '加入歌單'])
  await page.keyboard.press('Escape')
  // The song that is playing is on the home page's top card, with a way to the queue.
  await page.getByRole('region', { name: '正在播放' }).getByRole('button', { name: '開啟佇列' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/queue$`))
})

test("opens somebody else's shared playlist read-only, adds it to the queue and copies it", async ({ page }) => {
  await openHome(page)
  await sharedRow(page).getByRole('button', { name: /^深夜 Chill/ }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/shared/\\d+$`))
  await expect(page.getByRole('heading', { name: '深夜 Chill', level: 2 })).toBeVisible()
  await expect(page.getByRole('main').getByText('Aiko 愛子')).toBeVisible()
  const songs = page.getByRole('grid', { name: '《深夜 Chill》的歌曲' }).getByRole('row')
  await expect(songs).toHaveCount(5)

  await test.step('it is read-only', async () => {
    await expect(page.getByRole('button', { name: /拖曳/ })).toHaveCount(0)
    await page.getByRole('button', { name: '歌單的更多操作' }).click()
    await expect(page.getByRole('menuitem')).toHaveText(['插播', '立即播放', '複製到我的歌單'])
    await page.keyboard.press('Escape')
  })

  await test.step('add the playlist to the queue', async () => {
    await page.getByRole('button', { name: '加入佇列', exact: true }).click()
    await expect(page.getByText('已加入歌單《深夜 Chill》共 5 首')).toBeVisible()
  })

  await test.step('one song, from its row', async () => {
    await songs.nth(1).click()
    await expect(page.getByText(/^已加入《/).first()).toBeVisible()
  })

  let copyId = ''
  await test.step('copy it to my playlists and open the copy', async () => {
    await page.getByRole('button', { name: '歌單的更多操作' }).click()
    await page.getByRole('menuitem', { name: '複製到我的歌單' }).click()
    const toast = page.getByText('已複製到我的歌單')
    await expect(toast).toBeVisible()
    await page.getByRole('button', { name: '開啟', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/playlists/\\d+$`))
    copyId = new URL(page.url()).pathname.split('/').pop()!
    await expect(page.getByRole('heading', { name: '深夜 Chill', level: 2 })).toBeVisible()
    await expect(page.getByRole('grid', { name: '《深夜 Chill》的歌曲' }).getByRole('row')).toHaveCount(5)
    // The copy is the viewer's own: it is not shared.
    await expect(page.getByText(/^公開到/)).toHaveCount(0)
  })

  expect((await del(page, `/api/playlists/${copyId}`)).status()).toBe(204)
})

test('a shared playlist that does not exist says so, with a way back', async ({ page }) => {
  await page.goto(`/g/${GUILD}/shared/99999`)
  await expect(page.getByText('找不到這個歌單')).toBeVisible()
  await page.getByRole('button', { name: '回到歌單' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/playlists$`))
})

test("the playlists page has a switch to the server's shared playlists", async ({ page }) => {
  await page.goto(`/g/${GUILD}/playlists`)
  await expect(page.getByRole('radio', { name: '我的歌單' })).toBeChecked()
  await page.getByRole('radio', { name: '這個伺服器的公開歌單' }).click()
  const list = page.getByRole('list', { name: '這個伺服器的公開歌單' })
  await expect(list.getByRole('button', { name: /^深夜 Chill/ })).toContainText('Aiko 愛子')
  await expect(page.getByRole('button', { name: '新增歌單' })).toBeHidden()
  // The viewer's own shared playlist opens as the editable one.
  await list.getByRole('button', { name: /^Lofi 收藏/ }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/playlists/\\d+$`))
  await expect(page.getByRole('heading', { name: 'Lofi 收藏', level: 2 })).toBeVisible()
  await expect(page.getByText('公開到:Lab 實驗室')).toBeVisible()
})

test('sharing one of my playlists to the server puts it on the home page', async ({ page }) => {
  const name = unique('E2E 公開')
  await openHome(page)
  const made = await post(page, '/api/playlists', { name })
  expect(made.status()).toBe(201)
  const { id } = (await made.json()) as { id: string }
  expect((await post(page, `/api/playlists/${id}/tracks`, { tracks: [{ title: 'Share Me', url: 'https://example.test/c1', durationMs: 200_000, thumbnailUrl: '' }] })).ok()).toBe(true)

  await test.step('share it from the card menu', async () => {
    await page.goto(`/g/${GUILD}/playlists`)
    const card = page.getByRole('list', { name: '歌單' }).getByRole('button', { name: new RegExp(`^${name}`) })
    await expect(card).toBeVisible()
    await page.getByRole('button', { name: `《${name}》的更多操作` }).click()
    await page.getByRole('menuitem', { name: '公開設定…' }).click()
    const dialog = page.getByRole('dialog', { name: /公開設定/ })
    await expect(dialog.getByText('選擇的伺服器裡,所有成員都能看到並播放這個歌單,但不能修改。')).toBeVisible()
    await expect(dialog.getByRole('checkbox', { name: 'Lab 實驗室' })).not.toBeChecked()
    // The input itself is visually hidden: a click on the row is what a person does.
    await dialog.getByText('Lab 實驗室', { exact: true }).click()
    await expect(dialog.getByRole('checkbox', { name: 'Lab 實驗室' })).toBeChecked()
    await dialog.getByRole('button', { name: '儲存' }).click()
    await expect(page.getByText('已公開到 1 個伺服器')).toBeVisible()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('img', { name: '公開到 1 個伺服器' })).toHaveCount(2) // Lofi 收藏 and this one
  })

  await test.step('it is on the home page, in the shared row, with me as the owner', async () => {
    await page.getByRole('navigation').getByRole('button', { name: '首頁' }).click()
    await expect(page).toHaveURL(new RegExp(`/g/${GUILD}$`))
    const mine = sharedRow(page).getByRole('button', { name: new RegExp(`^${name}`) })
    await expect(mine).toBeVisible()
    await expect(mine).toContainText('Dev User')
    await mine.click()
    // Mine: the editable page, which says where it is shared.
    await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/playlists/${id}$`))
    await expect(page.getByText('公開到:Lab 實驗室')).toBeVisible()
  })

  await test.step('unsharing from the detail page takes it off the home page', async () => {
    await page.getByRole('button', { name: '歌單的更多操作' }).click()
    await page.getByRole('menuitem', { name: '公開設定…' }).click()
    const dialog = page.getByRole('dialog', { name: /公開設定/ })
    await expect(dialog.getByRole('checkbox', { name: 'Lab 實驗室' })).toBeChecked()
    await dialog.getByText('Lab 實驗室', { exact: true }).click()
    await expect(dialog.getByRole('checkbox', { name: 'Lab 實驗室' })).not.toBeChecked()
    await dialog.getByRole('button', { name: '儲存' }).click()
    await expect(page.getByText('已取消公開')).toBeVisible()
    await expect(page.getByText(/^公開到:/)).toHaveCount(0)
    await page.goto(`/g/${GUILD}`)
    await expect(sharedRow(page)).toBeVisible()
    await expect(sharedRow(page).getByRole('button', { name: new RegExp(`^${name}`) })).toHaveCount(0)
  })

  expect((await del(page, `/api/playlists/${id}`)).status()).toBe(204)
})

test('customizes home page sections: reorders, hides, restores, persists to /api/me, and resets to default (M19)', async ({ page }) => {
  await openHome(page)
  const defaultHeadings = ['電台', '喜歡的歌曲', '伺服器的公開歌單', '我的歌單', '本週熱門', '最近播過']
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(defaultHeadings)

  // Move "伺服器的公開歌單" up above "喜歡的歌曲" via keyboard on its drag handle.
  const sharedHandle = page.getByRole('button', { name: '拖曳「伺服器的公開歌單」調整順序' })
  await sharedHandle.focus()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['電台', '伺服器的公開歌單', '喜歡的歌曲', '我的歌單', '本週熱門', '最近播過'])

  // Hide "本週熱門"
  await page.getByRole('button', { name: '隱藏「本週熱門」' }).click()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['電台', '伺服器的公開歌單', '喜歡的歌曲', '我的歌單', '最近播過'])

  // Customization footer appears and preferences are persisted to the backend
  const customize = page.getByRole('group', { name: '首頁區塊顯示設定' })
  await expect(customize.getByRole('button', { name: '顯示「本週熱門」' })).toBeVisible()
  await expect
    .poll(async () => {
      const me = (await (await page.request.get('/api/me')).json()) as { prefs: { homeOrder: string[]; homeHidden: string[] } }
      return { order: me.prefs.homeOrder.slice(0, 4), hidden: me.prefs.homeHidden }
    })
    .toEqual({ order: ['radio', 'shared', 'favorites', 'mine'], hidden: ['charts'] })

  // Reloading preserves the customized order and hidden section
  await page.reload()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['電台', '伺服器的公開歌單', '喜歡的歌曲', '我的歌單', '最近播過'])

  // Restore "本週熱門" individually, then reset to default order
  await customize.getByRole('button', { name: '顯示「本週熱門」' }).click()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['電台', '伺服器的公開歌單', '喜歡的歌曲', '我的歌單', '本週熱門', '最近播過'])
  await customize.getByRole('button', { name: '重設預設順序' }).click()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(defaultHeadings)
  await expect(customize).toHaveCount(0)
})
