import { expect, test as setup } from './fixtures.ts'
import { STORAGE_STATE } from './helpers.ts'

// The other specs start from this signed-in session, so they do not each go through the login (rate limited at 20 a minute).

setup('sign in once through the fake Discord', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: '使用 Discord 登入' }).click()
  // Stop at the picker: opening a server would remember it and skip the picker for later specs.
  await expect(page.getByRole('heading', { name: '選擇伺服器' })).toBeVisible()
  await page.context().storageState({ path: STORAGE_STATE })
})
