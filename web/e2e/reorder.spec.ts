import { type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { GUILD, openGuild, queueSongs, resetBackend } from './helpers.ts'

// Drag and drop reordering of the queue, with the real pointer and the real keyboard drag. Starts
// from the saved session (see playwright.config.ts). The Ctrl+Up / Ctrl+Down path is in smoke.spec.ts.

const serverOrder = async (page: Page) =>
  ((await (await page.request.get(`/api/g/${GUILD}`)).json()) as { state: { queue: { title: string }[] } }).state.queue.map((t) => t.title.slice(0, 2))

test.beforeEach(async ({ page }) => {
  await resetBackend(page)
  await queueSongs(page, 'c4', 'c2', 'c3', 'c5') // c4 plays; upcoming: Spiral, 祈りの唄, Short test clip
  await openGuild(page)
  await expect(page.getByRole('grid', { name: '接下來' }).getByRole('row')).toHaveCount(3)
})

test('dragging a row by its handle with the mouse drops it where the line shows', async ({ page }) => {
  const rows = page.getByRole('grid', { name: '接下來' }).getByRole('row')
  const first = rows.nth(0)
  await expect(first).toContainText('Spiral')
  await first.hover()
  const handle = first.getByRole('button', { name: /^拖曳/ })
  await expect(handle).toBeVisible()
  const from = (await handle.boundingBox())!
  const last = (await rows.nth(2).boundingBox())!

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  // Several small moves: the drop target follows the pointer, a single jump would skip it.
  const startY = from.y + from.height / 2
  const endY = last.y + last.height * 0.85 // the lower half of the last row: "after" it
  for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + from.width / 2 + 20, startY + ((endY - startY) * i) / 12)
  await page.mouse.up()

  await expect(rows.nth(2)).toContainText('Spiral')
  await expect(rows.nth(0)).toContainText('祈りの唄')
  await expect(rows.nth(1)).toContainText('Short test clip')
  await expect.poll(() => serverOrder(page)).toEqual(['祈り', 'Sh', '【無'])
})

test('the keyboard can drag too: Enter on the handle, arrows to a spot, Enter to drop', async ({ page }) => {
  const rows = page.getByRole('grid', { name: '接下來' }).getByRole('row')
  await rows.nth(0).focus()
  await page.keyboard.press('ArrowRight') // into the row: the drag handle is its first control
  const handle = rows.nth(0).getByRole('button', { name: /^拖曳/ })
  await expect(handle).toBeFocused()
  await page.keyboard.press('Enter')
  // Drag mode: arrows pick a drop target, Enter drops it there.
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')

  // Two steps down from the first row's own spot is below the last row.
  await expect.poll(() => serverOrder(page)).toEqual(['祈り', 'Sh', '【無'])
  await expect(rows.nth(2)).toContainText('Spiral')
})
