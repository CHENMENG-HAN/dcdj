import { type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { GUILD, openGuild, post, resetBackend } from './helpers.ts'

// User playlists (M10), against the fake backend (the real web server on in-memory SQLite). Playlists belong to the signed-in
// user and are not reset with the queue, so every test makes its own, with a name nobody else uses.

test.beforeEach(async ({ page }) => {
  await resetBackend(page)
})

const unique = (label: string) => `${label} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
const card = (page: Page, name: string) => page.getByRole('list', { name: '歌單' }).getByRole('button', { name: new RegExp(`^${name}`) })

/** A playlist holding Track 1..n (links of the fake catalog), made through the API. Resolves its id. */
async function seedPlaylist(page: Page, name: string, count: number): Promise<string> {
  await openGuild(page) // any page of the app: the API calls below take the page's origin
  const made = await post(page, '/api/playlists', { name })
  expect(made.status()).toBe(201)
  const { id } = (await made.json()) as { id: string }
  for (let n = 1; n <= count; n++) {
    const added = await post(page, `/api/playlists/${id}/tracks`, { tracks: [{ title: `Track ${n}`, url: `https://example.test/c${n}`, durationMs: 200_000, thumbnailUrl: '' }] })
    expect(added.ok()).toBe(true)
  }
  return id
}

const serverTitles = async (page: Page, id: string) => ((await (await page.request.get(`/api/playlists/${id}`)).json()) as { tracks: { title: string }[] }).tracks.map((t) => t.title)
const rows = (page: Page, name: string) => page.getByRole('grid', { name: `《${name}》的歌曲` }).getByRole('row')

test('create a playlist, add a song from search, open it and add it to the queue', async ({ page }) => {
  const name = unique('E2E 歌單')
  await openGuild(page)

  await test.step('the playlists page is the sidebar\'s fourth entry', async () => {
    await page.getByRole('navigation').getByRole('button', { name: '歌單' }).click()
    await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/playlists$`))
    await expect(page.getByRole('heading', { name: '歌單', level: 1 })).toBeVisible()
    await expect(page.getByRole('navigation').getByRole('button', { name: '歌單' })).toHaveAttribute('aria-current', 'page')
  })

  await test.step('create it from the dialog', async () => {
    await page.getByRole('button', { name: '新增歌單' }).click()
    const dialog = page.getByRole('dialog', { name: '新增歌單' })
    await dialog.getByRole('textbox', { name: '名稱' }).fill(name)
    await dialog.getByRole('textbox', { name: '名稱' }).press('Enter')
    await expect(dialog).toBeHidden()
    await expect(card(page, name)).toContainText('0 首')
  })

  await test.step('add a search result with its row menu', async () => {
    await page.getByRole('button', { name: '搜尋歌曲' }).click()
    const palette = page.getByRole('dialog', { name: '搜尋歌曲' })
    const input = palette.getByRole('searchbox')
    await input.fill('lofi jazz')
    await input.press('Enter')
    const row = palette.getByRole('listbox', { name: '搜尋結果' }).getByRole('option').first()
    await expect(row).toContainText('Lofi Jazz Cafe')
    await row.hover()
    await row.locator('[data-more]').click()
    await page.getByRole('menuitem', { name: '加入歌單' }).click()
    await page.getByRole('menuitem', { name: new RegExp(name) }).click()
    await expect(page.getByText(`已加入《${name}》`)).toBeVisible()
    await expect(input).toBeFocused()
    // Adding the same song again says it is already there.
    await row.hover()
    await row.locator('[data-more]').click()
    await page.getByRole('menuitem', { name: '加入歌單' }).click()
    await page.getByRole('menuitem', { name: new RegExp(name) }).click()
    await expect(page.getByText(`已在《${name}》中`)).toBeVisible()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(palette).toBeHidden()
  })

  await test.step('the card shows the song, and opens the playlist', async () => {
    await expect(card(page, name)).toContainText('1 首')
    await card(page, name).click()
    await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/playlists/\\d+$`))
    await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible()
    await expect(rows(page, name)).toHaveCount(1)
    await expect(rows(page, name).first()).toContainText('Lofi Jazz Cafe')
  })

  await test.step('add the playlist to the queue', async () => {
    await page.getByRole('button', { name: '加入佇列' }).click()
    await expect(page.getByText(`已加入歌單《${name}》共 1 首`)).toBeVisible()
    await expect(page.getByRole('region', { name: '播放器' })).toContainText('Lofi Jazz Cafe')
  })
})

test('the empty state search button adds to that playlist, not to the queue', async ({ page }) => {
  const name = unique('Empty')
  const id = await seedPlaylist(page, name, 0)
  await page.goto(`/g/${GUILD}/playlists/${id}`)
  await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible()
  await expect(page.getByText('這個歌單還沒有歌曲')).toBeVisible()

  await page.getByRole('main').getByRole('button', { name: '搜尋歌曲' }).last().click()
  const palette = page.getByRole('dialog', { name: '搜尋歌曲' })
  await expect(palette.getByText(`加入到《${name}》`)).toBeVisible()
  const input = palette.getByRole('searchbox')
  await input.fill('lofi jazz')
  await input.press('Enter')
  const row = palette.getByRole('listbox', { name: '搜尋結果' }).getByRole('option').first()
  await expect(row).toContainText('Lofi Jazz Cafe')
  await input.press('Enter')

  await expect(page.getByText(`已加入《${name}》`)).toBeVisible()
  await expect(row).toContainText('已加入')
  await expect(palette).toBeVisible() // stays open
  await expect.poll(() => serverTitles(page, id)).toEqual(['Lofi Jazz Cafe - Rainy Night'])

  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(palette).toBeHidden()
  await expect(rows(page, name)).toHaveCount(1) // the page behind refreshed
  await expect(rows(page, name).first()).toContainText('Lofi Jazz Cafe')

  // Nothing went to the queue.
  const queue = (await (await page.request.get(`/api/g/${GUILD}`)).json()) as { state: { current: unknown; queue: unknown[] } }
  expect(queue.state.current ?? null).toBeNull()
  expect(queue.state.queue).toHaveLength(0)

  // Back in normal mode afterwards.
  await page.keyboard.press('/')
  await expect(page.getByRole('dialog', { name: '搜尋歌曲' }).getByText(/加入到《/)).toBeHidden()
})

test('G then P opens the playlists page, which keeps working without a voice channel', async ({ page }) => {
  await openGuild(page)
  await page.keyboard.press('g')
  await page.keyboard.press('p')
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/playlists$`))

  // Managing playlists needs no voice channel; adding to the queue does, and says why.
  await page.request.get('/dev/voice?mode=none')
  const name = unique('Voice')
  const id = await seedPlaylist(page, name, 2)
  await page.goto(`/g/${GUILD}/playlists/${id}`)
  await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible()
  await expect(page.getByRole('main').getByText('加入語音頻道才能控制播放')).toBeVisible()
  await expect(page.getByRole('button', { name: '加入佇列' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '從歌單移除《Track 1》' })).toBeEnabled()
})

test('a song is moved with Ctrl+Down and removed with an Undo that puts it back', async ({ page }) => {
  const name = unique('Order')
  const id = await seedPlaylist(page, name, 3)
  await page.goto(`/g/${GUILD}/playlists/${id}`)
  await expect(rows(page, name)).toHaveCount(3)

  await rows(page, name).nth(0).focus()
  await page.keyboard.press('Control+ArrowDown')
  await expect(rows(page, name).nth(1)).toContainText('Track 1')
  await expect.poll(() => serverTitles(page, id)).toEqual(['Track 2', 'Track 1', 'Track 3'])
  await page.reload() // the order is the server's
  await expect(rows(page, name).nth(1)).toContainText('Track 1')

  await rows(page, name).nth(1).hover()
  await page.getByRole('button', { name: '從歌單移除《Track 1》' }).click()
  await expect(page.getByText('已從歌單移除')).toBeVisible()
  await expect(rows(page, name)).toHaveCount(2)
  await page.getByRole('button', { name: '復原' }).click()
  await expect(page.getByText('已復原')).toBeVisible()
  await expect(rows(page, name)).toHaveCount(3)
  await expect.poll(() => serverTitles(page, id)).toEqual(['Track 2', 'Track 1', 'Track 3'])
})

test('dragging a song by its handle reorders the playlist', async ({ page }) => {
  const name = unique('Drag')
  const id = await seedPlaylist(page, name, 3)
  await page.goto(`/g/${GUILD}/playlists/${id}`)
  const list = rows(page, name)
  await expect(list).toHaveCount(3)
  const first = list.nth(0)
  await first.hover()
  const handle = first.getByRole('button', { name: /^拖曳/ })
  await expect(handle).toBeVisible()
  const from = (await handle.boundingBox())!
  const last = (await list.nth(2).boundingBox())!

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  const startY = from.y + from.height / 2
  const endY = last.y + last.height * 0.85 // the lower half of the last row: "after" it
  for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + from.width / 2 + 20, startY + ((endY - startY) * i) / 12)
  await page.mouse.up()

  await expect(list.nth(2)).toContainText('Track 1')
  await expect.poll(() => serverTitles(page, id)).toEqual(['Track 2', 'Track 3', 'Track 1'])
})

test('the queue can be saved as a playlist, and the toast opens it', async ({ page }) => {
  await post(page, `/api/g/${GUILD}/stop`)
  await openGuild(page)
  for (const c of ['c4', 'c2']) expect((await post(page, `/api/g/${GUILD}/play`, { query: `https://example.test/${c}` })).ok()).toBe(true)
  await expect(page.getByRole('grid', { name: '接下來' }).getByRole('row')).toHaveCount(1)

  await page.getByRole('button', { name: '存成歌單' }).click()
  const dialog = page.getByRole('dialog', { name: '把佇列存成歌單' })
  await expect(dialog.getByRole('textbox', { name: '名稱' })).toHaveValue(/^佇列 /)
  const name = unique('Saved')
  await dialog.getByRole('textbox', { name: '名稱' }).fill(name)
  await dialog.getByRole('button', { name: '建立' }).click()
  await expect(page.getByText(`已存成歌單《${name}》,共 2 首`)).toBeVisible()
  await page.getByRole('button', { name: '開啟' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/playlists/\\d+$`))
  await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible()
  await expect(rows(page, name)).toHaveCount(2)
})
