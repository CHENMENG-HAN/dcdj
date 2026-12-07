import { expect, test } from './fixtures.ts'

import { GUILD, queueSongs, resetBackend, setVoice } from './helpers.ts'

// Login through the fake Discord, pick the server, queue a song and drive the player, against the
// built frontend served by the bot with its real Content-Security-Policy.
test('login, pick a server, search, add, play, skip, lose the voice channel and sign out', async ({ page, request }) => {
  // A Content-Security-Policy violation shows up as a console error: the real policy must not break the app.
  const problems: string[] = []
  // The signed-out screen is driven by `/api/me` answering 401, which browsers log as a console
  // error ("Failed to load resource"). That is expected, so only that exact case is ignored.
  const expected401 = (text: string) => /Failed to load resource.*status of 401/.test(text)
  page.on('console', (m) => m.type() === 'error' && !expected401(m.text()) && problems.push(m.text()))
  page.on('pageerror', (e) => problems.push(String(e)))

  await test.step('start signed out, with the simulated voice state in the bot channel', async () => {
    await setVoice(request, 'same')
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'dcdj' })).toBeVisible()
  })

  await test.step('sign in (the fake Discord approves at once) and pick the server', async () => {
    await page.getByRole('link', { name: '使用 Discord 登入' }).click()
    await expect(page.getByRole('heading', { name: '選擇伺服器' })).toBeVisible()
    await page.getByRole('link', { name: /Lab 實驗室/ }).click()
    // The server opens on its home page.
    await expect(page).toHaveURL(new RegExp(`/g/${GUILD}$`))
    await expect(page.getByRole('heading', { name: '首頁', level: 1 })).toBeVisible()
    await expect(page.getByRole('region', { name: '播放器' })).toBeVisible()
  })

  await test.step('the queue is the sidebar\'s second entry', async () => {
    await page.getByRole('navigation').getByRole('button', { name: /^佇列/ }).click()
    await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/queue$`))
    await expect(page.getByRole('heading', { name: '佇列', level: 1 })).toBeVisible()
  })

  await test.step('a song queued the way the bot would starts playing, live', async () => {
    // A previous run may have left songs in the in-memory backend: start from an empty queue.
    await resetBackend(page)

    const origin = new URL(page.url()).origin
    const res = await page.request.post(`/api/g/${GUILD}/play`, { headers: { origin }, data: { query: 'https://example.test/c4' } })
    expect(res.ok()).toBe(true)
    const player = page.getByRole('region', { name: '播放器' })
    await expect(player.getByText('Lofi Hip Hop Mix - Beats to Relax')).toBeVisible()
    await expect(player.getByRole('button', { name: '暫停' })).toBeVisible()
  })

  await test.step('the cover is loaded through the same-origin proxy', async () => {
    const cover = page.locator('img[src^="/api/cover?u="]').first()
    await expect(cover).toBeVisible()
    expect(await cover.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  })

  await test.step('pause from the button is confirmed by the server', async () => {
    const player = page.getByRole('region', { name: '播放器' })
    await player.getByRole('button', { name: '暫停' }).click()
    await expect(player.getByRole('button', { name: '播放', exact: true })).toBeVisible()
  })

  await test.step('expand to full screen and collapse with Escape', async () => {
    await page.getByRole('button', { name: '展開全螢幕' }).click()
    const dialog = page.getByRole('dialog', { name: '正在播放' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: 'Lofi Hip Hop Mix - Beats to Relax' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('region', { name: '播放器' })).toBeVisible()
  })

  await test.step('click the player bar background to open full screen, fold the up-next panel away and back, then close with 收合', async () => {
    // The bar's left padding is plain background: no control sits there.
    await page.getByRole('region', { name: '播放器' }).click({ position: { x: 4, y: 36 } })
    const dialog = page.getByRole('dialog', { name: '正在播放' })
    await expect(dialog).toBeVisible()
    // The panel starts collapsed (nothing stored yet): only the pill shows.
    await expect(dialog.getByRole('tablist', { name: '面板分頁' })).toBeHidden()
    const pill = dialog.getByRole('button', { name: /^接下來 \d+ 首$/ })
    await expect(pill).toBeVisible()

    await pill.click()
    await expect(dialog.getByRole('tablist', { name: '面板分頁' })).toBeVisible()
    await expect(pill).toBeHidden()

    await dialog.getByRole('button', { name: '收起接下來' }).click()
    await expect(dialog.getByRole('tablist', { name: '面板分頁' })).toBeHidden()
    await expect(pill).toBeVisible()

    await dialog.getByRole('button', { name: '收合' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('region', { name: '播放器' })).toBeVisible()
  })

  await test.step('queue two more songs, see them on the queue page, and remove one', async () => {
    const origin = new URL(page.url()).origin
    for (const id of ['c2', 'c3']) {
      const res = await page.request.post(`/api/g/${GUILD}/play`, { headers: { origin }, data: { query: `https://example.test/${id}` } })
      expect(res.ok()).toBe(true)
    }
    const list = page.getByRole('grid', { name: '接下來' })
    await expect(list.getByRole('row')).toHaveCount(2)
    await expect(list.getByRole('row').first()).toContainText('Spiral')
    await expect(list.getByRole('row').last()).toContainText('祈りの唄')
    await expect(page.getByText('接下來 2 首 · 共 8 分鐘')).toBeVisible()
    await expect(page.getByRole('button', { name: /^佇列\s*2$/ })).toBeVisible()
    await expect(page.getByRole('region', { name: '正在播放' })).toContainText('Lofi Hip Hop Mix - Beats to Relax')

    await list.getByRole('row').first().hover()
    await page.getByRole('button', { name: /^從佇列移除《【無職轉生】/ }).click()
    await expect(list.getByRole('row')).toHaveCount(1)
    await expect(list.getByRole('row').first()).toContainText('祈りの唄')
    await expect(page.getByText('接下來 1 首 · 共 4 分鐘')).toBeVisible()
    await expect(page.getByRole('button', { name: /^佇列\s*1$/ })).toBeVisible()
  })

  await test.step('a removal sent with a stale position still removes the track the user meant', async () => {
    // Driven through the API: the UI cannot be held in a stale state deterministically.
    const origin = new URL(page.url()).origin
    const headers = { origin }
    for (const id of ['c2', 'c5']) {
      expect((await page.request.post(`/api/g/${GUILD}/play`, { headers, data: { query: `https://example.test/${id}` } })).ok()).toBe(true)
    }
    const queue = async () => ((await (await page.request.get(`/api/g/${GUILD}`)).json()) as { state: { queue: { id: string; title: string }[] } }).state.queue
    const [a, b, c] = await queue() // [祈りの唄, Spiral, Short test clip]
    expect([a!.title, b!.title, c!.title]).toEqual(['祈りの唄', expect.stringContaining('Spiral'), 'Short test clip (20s)'])

    // Someone else removes the first track; our view still has Spiral at position 2.
    expect((await page.request.post(`/api/g/${GUILD}/remove`, { headers, data: { position: 1, trackId: a!.id } })).status()).toBe(204)
    expect((await page.request.post(`/api/g/${GUILD}/remove`, { headers, data: { position: 2, trackId: b!.id } })).status()).toBe(204)
    expect((await queue()).map((t) => t.id)).toEqual([c!.id]) // Spiral went, not the short clip

    // The track is already gone: refuse instead of removing a neighbour.
    const gone = await page.request.post(`/api/g/${GUILD}/remove`, { headers, data: { position: 1, trackId: b!.id } })
    expect(gone.status()).toBe(409)
    expect(await gone.json()).toMatchObject({ error: 'queue_changed' })
    expect((await queue()).map((t) => t.id)).toEqual([c!.id])
  })

  await test.step('search with / : add one result with Enter, see it marked and in the queue', async () => {
    await page.keyboard.press('/')
    const palette = page.getByRole('dialog', { name: '搜尋歌曲' })
    await expect(palette).toBeVisible()
    await expect(palette.getByRole('searchbox')).toBeFocused()
    await palette.getByRole('searchbox').fill('lofi jazz')
    const results = palette.getByRole('listbox', { name: '搜尋結果' })
    await expect(results.getByRole('option')).toHaveCount(1)
    await expect(results.getByRole('option', { name: /Lofi Jazz Cafe/ })).toBeVisible()
    await palette.getByRole('searchbox').press('Enter')
    await expect(page.getByText('已加入《Lofi Jazz Cafe - Rainy Night》')).toBeVisible()
    await expect(results.getByRole('option', { name: /Lofi Jazz Cafe/ }).getByText('已加入')).toBeVisible()
    await expect(palette).toBeVisible() // stays open
    // after 3 seconds the mark gives way to the queued badge
    await expect(results.getByRole('option', { name: /Lofi Jazz Cafe/ }).getByText('佇列中')).toBeVisible({ timeout: 6000 })
  })

  await test.step('select two with Ctrl+Enter and add them with Shift+Enter', async () => {
    const palette = page.getByRole('dialog', { name: '搜尋歌曲' })
    const input = palette.getByRole('searchbox')
    await input.fill('lofi')
    const results = palette.getByRole('listbox', { name: '搜尋結果' })
    // The fake catalog has seven "lofi" songs; the list first shows the previous search's one row.
    await expect(results.getByRole('option')).toHaveCount(7)
    // Rows: Beats to Relax, Study Beats, Jazz Cafe, Sleepy Afternoon, Midnight Window, ...
    await expect(results.getByRole('option').nth(0)).toHaveAttribute('data-focused', 'true')
    for (let i = 0; i < 3; i++) await input.press('ArrowDown')
    await expect(results.getByRole('option').nth(3)).toHaveAttribute('data-focused', 'true')
    await input.press('Control+Enter')
    await input.press('ArrowDown')
    await input.press('Control+Enter')
    await expect(palette.getByText('已選 2 首')).toBeVisible()
    await input.press('Shift+Enter')
    await expect(page.getByText('已加入 2 首')).toBeVisible()
    await expect(results.getByRole('option', { name: /Sleepy Afternoon/ }).getByText('已加入')).toBeVisible()
    await expect(results.getByRole('option', { name: /Midnight Window/ }).getByText('已加入')).toBeVisible()
    await expect(palette.getByText(/已選/)).toBeHidden()
  })

  await test.step('Escape clears the input first, a second Escape closes the palette; the queue gained the songs', async () => {
    const palette = page.getByRole('dialog', { name: '搜尋歌曲' })
    await page.keyboard.press('Escape')
    await expect(palette.getByRole('searchbox')).toHaveValue('')
    await expect(palette).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(palette).toBeHidden()
    const list = page.getByRole('grid', { name: '接下來' })
    await expect(list.getByRole('row')).toHaveCount(4) // Short test clip, Jazz Cafe, Sleepy Afternoon, Midnight Window
    await expect(list.getByRole('row').nth(1)).toContainText('Lofi Jazz Cafe - Rainy Night')
    await expect(list.getByRole('row').nth(2)).toContainText('Lofi Anime Mix - Sleepy Afternoon')
    await expect(list.getByRole('row').nth(3)).toContainText('Lofi Piano - Midnight Window')
  })

  await test.step('paste a link: no search, a card, added with its button', async () => {
    await page.getByRole('button', { name: '搜尋歌曲' }).click() // the header trigger
    const palette = page.getByRole('dialog', { name: '搜尋歌曲' })
    await palette.getByRole('searchbox').fill('https://example.test/c11')
    const card = palette.getByRole('region', { name: '嘗試加入此網址' })
    await expect(card).toBeVisible()
    await expect(card.getByText('https://example.test/c11')).toBeVisible()
    await expect(palette.getByRole('option')).toHaveCount(0)
    await card.getByRole('button', { name: /嘗試加入此網址/ }).click()
    await expect(page.getByText('已加入《Lofi City Pop Drive》')).toBeVisible()
    await expect(card.getByText('已加入')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(palette).toBeHidden()
    await expect(page.getByRole('grid', { name: '接下來' }).getByRole('row')).toHaveCount(5)
  })

  await test.step('G S opens the search page, G Q goes back to the queue', async () => {
    await page.keyboard.press('g')
    await page.keyboard.press('s')
    await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/search$`))
    await expect(page.getByRole('heading', { name: '搜尋', level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: /^搜尋/ })).toHaveAttribute('aria-current', 'page')
    const input = page.getByRole('searchbox')
    await expect(input).toBeFocused()
    await input.fill('lofi')
    await expect(page.getByRole('listbox', { name: '搜尋結果' }).getByRole('option').first()).toBeVisible()
    // Shortcut letters are text here, even with the list rendered under the input (real key events).
    await input.fill('')
    await input.pressSequentially('smlf')
    await expect(input).toHaveValue('smlf')
    await input.fill('lofi')
    await expect(page.getByRole('listbox', { name: '搜尋結果' }).getByRole('option').first()).toBeVisible()
    // Typing "g q" in the input does nothing special; Escape twice lets go of it first.
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(input).not.toBeFocused()
    await page.keyboard.press('g')
    await page.keyboard.press('q')
    await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/queue$`))
    await expect(page.getByRole('grid', { name: '接下來' })).toBeVisible()
  })

  await test.step('skip: the next song in the queue becomes the current one', async () => {
    const list = page.getByRole('grid', { name: '接下來' })
    const state = (await (await page.request.get(`/api/g/${GUILD}`)).json()) as { state: { queue: { title: string }[] } }
    const next = state.state.queue[0]!.title
    const before = await list.getByRole('row').count()
    await page.getByRole('region', { name: '播放器' }).getByRole('button', { name: '下一首' }).click()
    await expect(page.getByRole('region', { name: '正在播放' })).toContainText(next)
    await expect(page.getByRole('region', { name: '播放器' })).toContainText(next)
    await expect(list.getByRole('row')).toHaveCount(before - 1)
    await expect(page.getByRole('region', { name: '正在播放' })).not.toContainText('Lofi Hip Hop Mix - Beats to Relax')
  })

  await test.step('not in the voice channel: a banner explains it and the controls are off; back in, they return', async () => {
    const player = page.getByRole('region', { name: '播放器' })
    await expect(player.getByRole('button', { name: '下一首' })).toBeEnabled()
    await setVoice(request, 'none')
    await expect(page.getByText('加入語音頻道才能控制播放')).toBeVisible()
    await expect(player.getByRole('button', { name: '下一首' })).toBeDisabled()
    await expect(player.getByRole('button', { name: /^(播放|暫停)$/ })).toBeDisabled()
    await setVoice(request, 'same')
    await expect(page.getByText('加入語音頻道才能控制播放')).toBeHidden()
    await expect(player.getByRole('button', { name: '下一首' })).toBeEnabled()
  })

  await test.step('reorder the queue from the keyboard: Ctrl+Down on the first row, then Ctrl+Up, and the server agrees', async () => {
    await resetBackend(page)
    await queueSongs(page, 'c4', 'c2', 'c3', 'c5') // c4 plays; c2, c3, c5 are upcoming
    const list = page.getByRole('grid', { name: '接下來' })
    const rows = list.getByRole('row')
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0)).toContainText('Spiral')
    await expect(rows.nth(1)).toContainText('祈りの唄')
    await expect(rows.nth(2)).toContainText('Short test clip')

    const serverTitles = async () =>
      ((await (await page.request.get(`/api/g/${GUILD}`)).json()) as { state: { queue: { title: string }[] } }).state.queue.map((t) => t.title)

    await rows.nth(0).focus()
    await page.keyboard.press('Control+ArrowDown')
    await expect(rows.nth(0)).toContainText('祈りの唄')
    await expect(rows.nth(1)).toContainText('Spiral')
    await expect(rows.nth(2)).toContainText('Short test clip')
    // The moved row keeps focus, and the server holds the same order.
    await expect(rows.nth(1)).toBeFocused()
    await expect.poll(async () => (await serverTitles()).map((t) => t.slice(0, 2))).toEqual(['祈り', '【無', 'Sh'])

    await page.keyboard.press('Control+ArrowUp')
    await expect(rows.nth(0)).toContainText('Spiral')
    await expect(rows.nth(1)).toContainText('祈りの唄')
    await expect(rows.nth(0)).toBeFocused()
    await expect.poll(async () => (await serverTitles()).map((t) => t.slice(0, 2))).toEqual(['【無', '祈り', 'Sh'])
    // No global shortcut fired on the way (Ctrl+arrows would otherwise seek): still playing, nothing seeked.
    await expect(page.getByRole('region', { name: '播放器' }).getByRole('button', { name: '暫停' })).toBeVisible()
  })

  await test.step('sign out from the user menu: back to the login screen', async () => {
    await page.getByRole('button', { name: 'Dev User', exact: true }).click()
    await page.getByRole('menuitem', { name: '登出' }).click()
    await expect(page.getByRole('link', { name: '使用 Discord 登入' })).toBeVisible()
    await expect(page.getByRole('region', { name: '播放器' })).toBeHidden()
  })

  expect(problems, `browser errors / CSP violations:\n${problems.join('\n')}`).toEqual([])
})
