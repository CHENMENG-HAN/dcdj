import { expect, test } from './fixtures.ts'
import { GUILD, openGuild, post, queueSongs, resetBackend } from './helpers.ts'

// The history page and the "your last queue is still here" card, against the fake backend (which records history the
// way the bot does and has /dev/alone to make the bot leave with a queue still saved).

test.beforeEach(async ({ page }) => {
  await resetBackend(page)
})

/** Plays c1, c2 and c3 one after another, so all three end up in the history. */
async function playThree(page: import('@playwright/test').Page) {
  await queueSongs(page, 'c1', 'c2', 'c3')
  await openGuild(page)
  for (const title of ['Spiral', '祈りの唄']) {
    expect((await post(page, `/api/g/${GUILD}/skip`)).ok()).toBe(true)
    await expect(page.getByRole('region', { name: '播放器' })).toContainText(title)
  }
}

test('the history page lists what played, filters to my requests, and adds an entry again', async ({ page }) => {
  await playThree(page)
  await page.getByRole('navigation').getByRole('button', { name: /^歷史/ }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/history$`))
  await expect(page.getByRole('heading', { name: '歷史', level: 1 })).toBeVisible()

  const list = page.getByRole('grid', { name: '播放歷史' })
  await expect(list.getByText('今天')).toBeVisible()
  await expect(list.getByRole('row', { name: /Horimiya/ }).first()).toBeVisible()
  await expect(list.getByRole('row', { name: /Spiral/ }).first()).toBeVisible()

  await page.getByRole('radio', { name: '我點的' }).click()
  await expect(page.getByRole('radio', { name: '我點的' })).toBeChecked()
  await expect(list.getByRole('row', { name: /Horimiya/ }).first()).toBeVisible()

  // The row menu (mouse): add an earlier song to the end of the queue.
  const row = list.getByRole('row', { name: /Horimiya/ }).first()
  await row.hover()
  await row.getByRole('button', { name: /的更多加入方式$/ }).click()
  await page.getByRole('menuitem', { name: '加入佇列' }).click()
  await expect(page.getByText(/已加入《Horimiya/)).toBeVisible()

  // Keyboard: focus a row and press Enter to add it too.
  await list.getByRole('row', { name: /Spiral/ }).first().focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText(/已加入《.*Spiral/).first()).toBeVisible()

  await page.getByRole('navigation').getByRole('button', { name: /^佇列/ }).click()
  await expect(page.getByRole('grid', { name: '接下來' }).getByRole('row')).toHaveCount(2)
})

test('G then H opens the history page', async ({ page }) => {
  await openGuild(page)
  await page.keyboard.press('g')
  await page.keyboard.press('h')
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/history$`))
})

test('Previous restarts the track or goes back, and the card brings a saved queue back', async ({ page }) => {
  await queueSongs(page, 'c1', 'c2', 'c3')
  await openGuild(page)
  await post(page, `/api/g/${GUILD}/skip`)
  await expect(page.getByRole('region', { name: '播放器' })).toContainText('Spiral')
  await page.getByRole('button', { name: '上一首' }).click() // just started: back to the first song
  await expect(page.getByRole('region', { name: '播放器' })).toContainText('Horimiya')

  // The bot leaves because nobody is listening; the queue stays saved.
  expect((await page.request.get('/dev/alone')).ok()).toBe(true)
  const card = page.getByRole('region', { name: /上次的佇列還在/ })
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: '繼續播放' }).click()
  await expect(page.getByText(/已繼續播放/)).toBeVisible()
  await expect(card).toBeHidden()
  await expect(page.getByRole('region', { name: '播放器' })).toContainText('Horimiya')
})

test('discarding the saved queue hides the card', async ({ page }) => {
  await queueSongs(page, 'c1', 'c2')
  await openGuild(page)
  expect((await page.request.get('/dev/alone')).ok()).toBe(true)
  const card = page.getByRole('region', { name: /上次的佇列還在/ })
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: '捨棄' }).click()
  await expect(card).toBeHidden()
})
