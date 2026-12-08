import AxeBuilder from '@axe-core/playwright'
import { type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { openGuild, queueSongs, resetBackend, settled } from './helpers.ts'

/**
 * The lyrics tab of the full-screen player (docs/features/lyrics.md), against the fake backend's canned lyrics
 * (bot/src/web/fakeLyrics.ts): c1 has LRCLIB + YouTube CC (ja, zh-Hant), c2 has synced Chinese lyrics,
 * c3 plain ones, c6 has YouTube CC only (ja, zh-Hant), c7 is instrumental.
 */
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await resetBackend(page)
})

/** Queue the song, open the full-screen player and the lyrics tab (Shift+L). */
async function openLyrics(page: Page, id: string) {
  await queueSongs(page, id)
  await openGuild(page)
  await page.getByRole('button', { name: '展開全螢幕' }).click()
  const dialog = page.getByRole('dialog', { name: '正在播放' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Shift+L')
  await expect(dialog.getByRole('tab', { name: '歌詞' })).toHaveAttribute('aria-selected', 'true')
  return dialog
}

test.describe.serial('c2 single-source LRCLIB', () => {
  test('synced lyrics appear, follow the song, and a line seeks when pressed', async ({ page }) => {
    const dialog = await openLyrics(page, 'c2')
    const list = dialog.getByRole('list', { name: '歌詞' })
    await expect(list.getByRole('button', { name: '夜色漸漸地亮起來' })).toBeVisible()
    await expect(list.getByRole('button', { name: '這首歌送給明天的你' })).toBeAttached()
    await expect(dialog.getByRole('link', { name: 'LRCLIB' })).toBeVisible()
    await expect(dialog.getByText('· Longman – Spiral')).toBeVisible()
    // An instrumental break shows a labelled note icon, not a glyph.
    await expect(list.getByRole('img', { name: '間奏' }).first()).toBeAttached()

    const progress = dialog.getByRole('slider', { name: '播放進度' })
    const before = await progress.getAttribute('aria-valuetext')
    await list.getByRole('button', { name: '這首歌送給明天的你' }).click()
    await expect(progress).not.toHaveAttribute('aria-valuetext', before!)
    await expect(list.getByRole('listitem').filter({ hasText: '這首歌送給明天的你' })).toHaveAttribute('aria-current', 'true')
  })

  test('reporting wrong lyrics ends in the "not found" state', async ({ page }) => {
    const dialog = await openLyrics(page, 'c2')
    await expect(dialog.getByRole('list', { name: '歌詞' })).toBeVisible()
    await dialog.getByRole('button', { name: '歌詞不對' }).click()
    await expect(dialog.getByText('找不到歌詞')).toBeVisible()
    await expect(dialog.getByRole('list', { name: '歌詞' })).toHaveCount(0)
  })
})

test('plain lyrics are shown as text with a note that they are not synced', async ({ page }) => {
  const dialog = await openLyrics(page, 'c3')
  await expect(dialog.getByText('此歌詞未同步')).toBeVisible()
  await expect(dialog.getByText('Sing it loud or sing it low')).toBeVisible()
  await expect(dialog.getByRole('list', { name: '歌詞' })).toHaveCount(0)
})

test('an instrumental shows its own state', async ({ page }) => {
  const dialog = await openLyrics(page, 'c7')
  await expect(dialog.getByText('純音樂')).toBeVisible()
})

test('YouTube CC auto-fallback serves viewer locale when LRCLIB has no lyrics', async ({ page }) => {
  const dialog = await openLyrics(page, 'c6')
  const list = dialog.getByRole('list', { name: '歌詞' })
  await expect(list.getByRole('button', { name: '漫長旅途中 發現的微弱光芒' })).toBeVisible()
  await expect(dialog.getByText('YouTube 字幕')).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'LRCLIB' })).toHaveCount(0)

  // Switch between YouTube CC languages (zh-Hant -> ja).
  await dialog.getByRole('button', { name: '歌詞來源：繁體中文' }).click()
  await page.getByRole('menuitemradio', { name: /日本語/ }).click()
  await expect(list.getByRole('button', { name: '長い旅の途中で 見つけた小さな光' })).toBeVisible()
})

test.describe.serial('c1 multi-source switcher and report fallback', () => {
  test('switches between LRCLIB and YouTube CC languages', async ({ page }) => {
    const dialog = await openLyrics(page, 'c1')
    const list = dialog.getByRole('list', { name: '歌詞' })
    await expect(list.getByRole('button', { name: '夜明けの空に 光が走る' })).toBeVisible()
    await expect(dialog.getByRole('link', { name: 'LRCLIB' })).toBeVisible()

    await dialog.getByRole('button', { name: '歌詞來源：LRCLIB' }).click()
    await page.getByRole('menuitemradio', { name: /繁體中文/ }).click()
    await expect(list.getByRole('button', { name: '聞到色彩與香水的氣息' })).toBeVisible()
    await expect(dialog.getByText('YouTube 字幕')).toBeVisible()

    await dialog.getByRole('button', { name: '歌詞來源：繁體中文' }).click()
    await page.getByRole('menuitemradio', { name: /LRCLIB/ }).click()
    await expect(list.getByRole('button', { name: '夜明けの空に 光が走る' })).toBeVisible()
  })

  test('reporting one source falls back to the remaining source', async ({ page }) => {
    const dialog = await openLyrics(page, 'c1')
    const list = dialog.getByRole('list', { name: '歌詞' })
    await expect(list.getByRole('button', { name: '夜明けの空に 光が走る' })).toBeVisible()
    await dialog.getByRole('button', { name: '歌詞不對' }).click()

    // LRCLIB was reported; falls back automatically to YouTube CC in zh-TW locale.
    await expect(list.getByRole('button', { name: '聞到色彩與香水的氣息' })).toBeVisible()
    await expect(dialog.getByText('YouTube 字幕')).toBeVisible()
  })
})

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`axe, ${colorScheme} scheme`, () => {
    test.use({ colorScheme })
    test('lyrics tab with source switcher', async ({ page }) => {
      const dialog = await openLyrics(page, 'c6')
      await expect(dialog.getByRole('button', { name: '漫長旅途中 發現的微弱光芒' })).toBeVisible()
      await expect(dialog.getByRole('button', { name: '歌詞來源：繁體中文' })).toBeVisible()
      await settled(page)
      const { violations } = await new AxeBuilder({ page }).analyze()
      const report = violations.map((v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.map((n) => `    ${n.target.join(' ')}\n    ${n.html.slice(0, 400)}`).join('\n')}`)
      expect(report, report.join('\n')).toEqual([])
    })
  })
}
