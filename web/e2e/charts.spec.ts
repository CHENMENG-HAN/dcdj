import { expect, test } from './fixtures.ts'
import { GUILD, openGuild, resetBackend } from './helpers.ts'

// The charts page (M15), against the fake backend: the Lab server has seeded plays by the Dev User, Aiko and Marcus
// (plus autoplay ones that must stay out of the requester ranking), spread over this week, this month and
// older. The top song this week is "Lofi Hip Hop Mix - Beats to Relax".

test.beforeEach(async ({ page }) => {
  await resetBackend(page)
})

test('opens from the sidebar and with G then C, and switches kind and range', async ({ page }) => {
  await openGuild(page)
  await page.getByRole('navigation').getByRole('button', { name: '排行榜' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/charts$`))
  await expect(page.getByRole('heading', { name: '排行榜', level: 1 })).toBeVisible()
  await expect(page.getByRole('navigation').getByRole('button', { name: '排行榜' })).toHaveAttribute('aria-current', 'page')

  const songs = page.getByRole('grid', { name: '歌曲排行' })
  await expect(songs.getByRole('row').first()).toContainText('Lofi Hip Hop Mix - Beats to Relax')
  await expect(songs.getByRole('row').first()).toContainText('8 次')
  const week = await songs.getByRole('row').count()

  await page.getByRole('radio', { name: '全部' }).click()
  await expect(page.getByRole('radio', { name: '全部' })).toBeChecked()
  await expect(songs.getByRole('row')).toHaveCount(12)
  expect(week).toBeLessThan(12)
  await page.getByRole('radio', { name: '本月' }).click()
  await expect(page.getByRole('radio', { name: '本月' })).toBeChecked()
  await expect(songs.getByRole('row')).toHaveCount(11)

  await page.getByRole('radio', { name: '點歌者' }).click()
  const people = page.getByRole('list', { name: '點歌者排行' })
  await expect(people.getByRole('listitem').first()).toBeVisible()
  await expect(people).toContainText('Aiko 愛子')
  await expect(people).toContainText('Marcus')
  await expect(people).not.toContainText('自動播放')
  const own = people.getByRole('listitem').filter({ hasText: 'Dev User' })
  await expect(own).toHaveAttribute('aria-current', 'true')
  await expect(own).toContainText('你')

  await page.getByRole('navigation').getByRole('button', { name: /^歷史/ }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/history$`))
  await page.keyboard.press('g')
  await page.keyboard.press('c')
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/charts$`))
})

test('plays a song from the chart', async ({ page }) => {
  await page.goto(`/g/${GUILD}/charts`)
  const songs = page.getByRole('grid', { name: '歌曲排行' })
  const row = songs.getByRole('row').first()
  await expect(row).toContainText('Lofi Hip Hop Mix - Beats to Relax')
  await row.click()
  await expect(page.getByText(/已加入《Lofi Hip Hop Mix/).or(page.getByText(/正在播放《Lofi Hip Hop Mix/)).first()).toBeVisible()
  await expect(page.getByRole('region', { name: '播放器' })).toContainText('Lofi Hip Hop Mix - Beats to Relax')

  // The menu: a second song goes next.
  const second = songs.getByRole('row').nth(1)
  await second.hover()
  await second.getByRole('button', { name: /的更多加入方式$/ }).click()
  await page.getByRole('menuitem', { name: /插播/ }).click()
  await expect(page.getByText(/《.+》.*(下一首|插播|已加入)/).first()).toBeVisible()
})

test('shows the song ranking on the home page and links to the charts', async ({ page }) => {
  await page.goto(`/g/${GUILD}`)
  const row = page.getByRole('region', { name: '本週熱門' })
  await expect(row).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 }).nth(4)).toHaveText('本週熱門') // after 電台, 喜歡的歌曲, 公開歌單, 我的歌單
  await expect(row.getByRole('listitem')).toHaveCount(10)
  await row.getByRole('button', { name: '查看全部本週熱門' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/charts$`))
})

test('the server setting turns the requester ranking off', async ({ page }) => {
  await page.goto('/') // the API helpers need the origin
  const origin = new URL(page.url()).origin
  const put = (body: unknown) => page.request.put(`/api/g/${GUILD}/settings`, { headers: { origin }, data: body })
  try {
    expect((await put({ showRequesterChart: false })).ok()).toBe(true)
    await page.goto(`/g/${GUILD}/charts`)
    await expect(page.getByRole('grid', { name: '歌曲排行' })).toBeVisible()
    await expect(page.getByRole('radio', { name: '點歌者' })).toHaveCount(0)
    expect((await page.request.get(`/api/g/${GUILD}/charts?kind=requesters&range=all`)).status()).toBe(404)
  } finally {
    expect((await put({ showRequesterChart: true })).ok()).toBe(true)
  }
})
