import AxeBuilder from '@axe-core/playwright'
import { type APIRequestContext, type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { GUILD, openGuild, queueSongs, resetBackend, settled } from './helpers.ts'

async function perms(request: APIRequestContext, query: string) {
  expect((await request.get(`/dev/perms?${query}`)).ok()).toBe(true)
}

async function putSettings(page: Page, data: unknown) {
  const origin = new URL(page.url().startsWith('http') ? page.url() : process.env.E2E_BACKEND_URL!).origin
  const res = await page.request.put(`/api/g/${GUILD}/settings`, { headers: { origin }, data })
  expect(res.ok()).toBe(true)
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await perms(page.request, 'manage=1&role=0&others=0')
  await resetBackend(page)
})

test.afterEach(async ({ page }) => {
  await perms(page.request, 'manage=1&role=0&others=0')
  await putSettings(page, { djEnabled: false, djRoleId: null })
})

test('listeners tab updates live via SSE, shows DJ badges, and opens from PlayerBar count button', async ({ page }) => {
  await queueSongs(page, 'c4')
  await openGuild(page)

  // PlayerBar shows the listener count button (currently 1: Dev User alone in voice).
  const bar = page.getByRole('region', { name: '播放器' })
  const countBtn = bar.getByRole('button', { name: '查看聽眾名單（1 位）' })
  await expect(countBtn).toBeVisible()
  await expect(countBtn).toContainText('1')

  // Clicking the PlayerBar listener count button opens full-screen directly to the Listeners tab.
  await countBtn.click()
  const dialog = page.getByRole('dialog', { name: '正在播放' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('tablist', { name: '面板分頁' }).getByRole('tab')).toHaveCount(3)
  await expect(dialog.getByRole('tab', { name: '聽眾' })).toHaveAttribute('aria-selected', 'true')

  const list = dialog.getByRole('list', { name: '聽眾名單' })
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list.getByRole('listitem').first()).toContainText('Dev User')
  await expect(list.getByRole('listitem').first()).toContainText('你')
  await expect(list.getByRole('listitem').first().getByRole('img', { name: '正在使用網頁版' })).toBeVisible()

  // Other listeners join in real time over SSE without reloading the page.
  await perms(page.request, 'others=2')
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(dialog.getByText('3 位聽眾')).toBeVisible()
  await expect(list.getByRole('listitem').nth(1)).toContainText('Aiko 愛子')
  await expect(list.getByRole('listitem').nth(2)).toContainText('Marcus')

  // Enabling DJ mode with a role updates DJ badges live.
  await putSettings(page, { djEnabled: true, djRoleId: '700000000000000001' })
  await perms(page.request, 'manage=0&role=1&others=2')
  await expect(list.getByRole('listitem').first()).toContainText('DJ')
  await expect(list.getByRole('listitem').nth(1)).not.toContainText('DJ')

  // U shortcut closes the panel when already on Listeners, and reopens it to Listeners.
  await page.keyboard.press('u')
  await expect(dialog.getByRole('tablist', { name: '面板分頁' })).toBeHidden()
  await page.keyboard.press('u')
  await expect(dialog.getByRole('tab', { name: '聽眾' })).toHaveAttribute('aria-selected', 'true')
})

test('listeners tab has no axe violations in dark and light color schemes', async ({ page }) => {
  await queueSongs(page, 'c4')
  await perms(page.request, 'role=1&others=2')
  await putSettings(page, { djEnabled: true, djRoleId: '700000000000000001' })
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await openGuild(page)
    await page.getByRole('region', { name: '播放器' }).getByRole('button', { name: /查看聽眾名單/ }).click()
    const dialog = page.getByRole('dialog', { name: '正在播放' })
    await expect(dialog.getByRole('list', { name: '聽眾名單' }).getByRole('listitem')).toHaveCount(3)
    await settled(page)
    const { violations } = await new AxeBuilder({ page }).analyze()
    const report = violations.map(
      (v) => `${v.id} (${v.impact}, ${colorScheme}): ${v.help}\n${v.nodes.map((n) => `    ${n.target.join(' ')}\n    ${n.html.slice(0, 400)}`).join('\n')}`,
    )
    expect(report, report.join('\n')).toEqual([])
  }
})
