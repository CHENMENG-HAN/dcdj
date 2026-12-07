import { type APIRequestContext, type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { GUILD, openGuild, queueSongs, resetBackend } from './helpers.ts'

// The settings page against the fake backend: personal preferences that follow the account, a server's settings, DJ mode
// locking the controls (the fake backend's /dev/perms makes the Dev User a non-DJ with other people in the channel), and the
// owner's System tab.

async function perms(request: APIRequestContext, query: string) {
  expect((await request.get(`/dev/perms?${query}`)).ok()).toBe(true)
}

async function put(page: Page, path: string, data: unknown) {
  const origin = new URL(page.url().startsWith('http') ? page.url() : process.env.E2E_BACKEND_URL!).origin
  const res = await page.request.put(path, { headers: { origin }, data })
  expect(res.ok()).toBe(true)
}

/** The visible face of a switch (its hidden input cannot be hit by a pointer, the way a person clicks the track). */
const face = (page: Page, name: string) => page.locator('label').filter({ has: page.getByRole('switch', { name }) })

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await resetBackend(page)
  await perms(page.request, 'manage=1&role=0&others=0')
  await put(page, '/api/me/prefs', { theme: 'system', locale: 'zh-TW', upNextOpen: false, fxStyle: 'classic', fxIntensity: 80, fxSpeed: 100 })
  await put(page, `/api/g/${GUILD}/settings`, { djEnabled: false, djRoleId: null, autoplay: false })
})

// The preferences live on the (per worker) backend: leave them as other specs expect.
test.afterEach(async ({ page }) => {
  await put(page, '/api/me/prefs', { theme: 'system', locale: 'zh-TW', upNextOpen: false, fxStyle: 'classic', fxIntensity: 80, fxSpeed: 100 })
  await perms(page.request, 'manage=1&role=0&others=0')
})

test('personal preferences are saved to the account and survive a reload', async ({ page }) => {
  await page.goto('/settings/personal')
  const theme = page.getByRole('radiogroup', { name: '外觀' })
  await theme.getByRole('radio', { name: '深色' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('radiogroup', { name: '「接下來」面板' }).getByRole('radio', { name: '展開' }).click()

  // Forget this browser's own copy: the server's must bring the choices back.
  await page.evaluate(() => window.localStorage.clear())
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('radiogroup', { name: '外觀' }).getByRole('radio', { name: '深色' })).toBeChecked()
  await expect(page.getByRole('radiogroup', { name: '「接下來」面板' }).getByRole('radio', { name: '展開' })).toBeChecked()
})

test('server settings save as they are changed', async ({ page }) => {
  await page.goto(`/settings/server/${GUILD}`)
  const autoplay = page.getByRole('switch', { name: '自動播放' })
  await expect(autoplay).not.toBeChecked()
  await face(page, '自動播放').click()
  await expect(autoplay).toBeChecked()
  await page.reload()
  await expect(page.getByRole('switch', { name: '自動播放' })).toBeChecked()

  const role = () => page.getByRole('button', { name: /DJ 身分組/ })
  await expect(role()).toBeDisabled()
  await face(page, 'DJ 模式').click()
  await expect(role()).toBeEnabled()
  await role().click()
  await page.getByRole('option', { name: 'DJ', exact: true }).click()
  await page.reload()
  await expect(role()).toContainText('DJ')
  await expect(role()).toBeEnabled()
})

test('the autoplay toggle in the player bar and the Settings switch are one setting', async ({ page }) => {
  await queueSongs(page, 'c1')
  await openGuild(page)
  const toggle = page.getByRole('region', { name: '播放器' }).getByRole('button', { name: '自動播放' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')

  await page.goto(`/settings/server/${GUILD}`)
  await expect(page.getByRole('switch', { name: '自動播放' })).toBeChecked()

  // And back: switching it off in Settings shows in the player once the page is opened again.
  await face(page, '自動播放').click()
  await expect(page.getByRole('switch', { name: '自動播放' })).not.toBeChecked()
  await openGuild(page)
  await expect(page.getByRole('region', { name: '播放器' }).getByRole('button', { name: '自動播放' })).toHaveAttribute('aria-pressed', 'false')

  // The A key does the same, and the full-screen player has its own toggle.
  await page.keyboard.press('a')
  await expect(page.getByRole('region', { name: '播放器' }).getByRole('button', { name: '自動播放' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('f')
  const fullscreen = page.getByRole('dialog', { name: '正在播放' })
  await expect(fullscreen.getByRole('button', { name: '自動播放' })).toHaveAttribute('aria-pressed', 'true')
  await fullscreen.getByRole('button', { name: '自動播放' }).click()
  await expect(fullscreen.getByRole('button', { name: '自動播放' })).toHaveAttribute('aria-pressed', 'false')
})

test('without Manage Server the settings are read-only', async ({ page }) => {
  await perms(page.request, 'manage=0')
  await page.goto(`/settings/server/${GUILD}`)
  await expect(page.getByText('需要「管理伺服器」權限才能修改這些設定。')).toBeVisible()
  await expect(page.getByRole('switch', { name: 'DJ 模式' })).toBeDisabled()
})

test('DJ mode locks the restricted controls for someone who is not a DJ', async ({ page }) => {
  await queueSongs(page, 'c1', 'c2')
  await put(page, `/api/g/${GUILD}/settings`, { djEnabled: true, djRoleId: '700000000000000001' })
  // Someone with Manage Server counts as a DJ, so take that away too.
  await perms(page.request, 'manage=0&role=0&others=2')
  await openGuild(page)
  await expect(page.getByRole('button', { name: '隨機排序' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '自動播放' })).toBeDisabled()
  await expect(page.getByRole('slider', { name: '播放進度' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '暫停' })).toBeEnabled()

  // Becoming a DJ unlocks them live.
  await perms(page.request, 'role=1')
  await expect(page.getByRole('button', { name: '隨機排序' })).toBeEnabled()
})

test('the System tab is the owner\'s', async ({ page }) => {
  await page.goto('/settings/system')
  await expect(page.getByRole('tab', { name: '系統' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: 'Bot 資訊' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '限制' })).toBeVisible()
  const queue = page.getByRole('textbox', { name: '佇列上限' })
  await queue.fill('0')
  await queue.blur()
  await expect(page.getByText('請輸入 1 到 5000 的整數')).toBeVisible()
  await expect(page.getByRole('button', { name: '儲存' })).toBeDisabled()
})
