import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { type Page, type TestInfo } from '@playwright/test'
import { expect, test } from '../fixtures.ts'
import { GUILD, queueSongs, resetBackend } from '../helpers.ts'

// The README's demo clips and screenshots, recorded from the real console on the fake backend (see
// playwright.media.config.ts). Each test records one clip and notes which part of its video to keep in
// clips.json; encode.mjs cuts those parts and joins them into docs/assets/demo.gif.

const OUT = path.resolve(import.meta.dirname, '..', '..', 'test-results', 'media')
const ASSETS = path.resolve(import.meta.dirname, '..', '..', '..', 'docs', 'assets')
const CLIPS = path.join(OUT, 'clips.json')
const pause = (page: Page, ms: number) => page.waitForTimeout(ms)

test.describe.configure({ mode: 'serial' })

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await resetBackend(page)
})

test.afterEach(async ({ page }) => {
  await page.request.get('/dev/quiz?action=end')
  await page.request.get('/dev/perms?others=0')
})

/** Marks the part of this test's video to keep, then saves the video next to clips.json. */
async function keep(page: Page, info: TestInfo, name: string, from: number, to: number) {
  await page.close()
  mkdirSync(OUT, { recursive: true })
  const file = path.join(OUT, `${name}.webm`)
  await page.video()!.saveAs(file)
  let clips: Record<string, { file: string; from: number; to: number }> = {}
  try {
    clips = JSON.parse(readFileSync(CLIPS, 'utf8')) as typeof clips
  } catch {
    // first clip
  }
  clips[name] = { file, from: from / 1000, to: to / 1000 }
  writeFileSync(CLIPS, JSON.stringify(clips, null, 2))
  info.annotations.push({ type: 'clip', description: `${name}: ${(from / 1000).toFixed(1)}s-${(to / 1000).toFixed(1)}s` })
}

test('1-lyrics: the full-screen player with synced lyrics', async ({ page }, info) => {
  const t0 = Date.now()
  await queueSongs(page, 'c2')
  await page.goto(`/g/${GUILD}/queue`)
  await expect(page.getByRole('region', { name: 'Player' })).toBeVisible()
  await pause(page, 600)

  const from = Date.now() - t0
  await page.getByRole('button', { name: 'Expand to full screen' }).click()
  const dialog = page.getByRole('dialog', { name: 'Now playing' })
  await expect(dialog).toBeVisible()
  await pause(page, 900)
  await page.keyboard.press('Shift+L')
  const list = dialog.getByRole('list', { name: 'Lyrics' })
  await expect(list.getByRole('button').first()).toBeVisible()
  await pause(page, 2500)
  // A line seeks when pressed, and the highlight follows the song from there.
  await list.getByRole('button', { name: '我們一起走過的路' }).click()
  await pause(page, 3500)
  await keep(page, info, '1-lyrics', from, Date.now() - t0)
})

test('2-quiz: a round of the music quiz with a friend', async ({ page }, info) => {
  const t0 = Date.now()
  await queueSongs(page, 'c3')
  await page.request.get('/dev/perms?others=1') // Aiko is in the bot's voice channel
  await page.goto(`/g/${GUILD}/quiz`)
  await expect(page.getByRole('heading', { name: 'Music quiz party' })).toBeVisible()
  await page.getByRole('radio', { name: 'External link' }).click()
  await page.getByRole('textbox', { name: 'Playlist link' }).fill('https://example.test/quiz-mix')
  await page.getByRole('radio', { name: '5 rounds', exact: true }).click()
  await page.getByRole('button', { name: 'Open lobby' }).click()
  await expect(page.getByRole('heading', { name: 'Waiting to start' })).toBeVisible()
  expect((await page.request.get('/dev/quiz?action=join')).ok()).toBe(true)
  await expect(page.getByRole('region', { name: /Players/ })).toContainText('Aiko')
  const start = page.getByRole('button', { name: 'Start quiz' })
  await expect(start).toBeEnabled()
  await pause(page, 600)

  const from = Date.now() - t0
  await start.click()
  for (let round = 1; round <= 2; round++) {
    await expect(page.getByRole('heading', { name: `Round ${round} of 5` })).toBeVisible()
    const choices = page.getByRole('group', { name: 'Choices' })
    await expect(choices.getByRole('button').first()).toBeEnabled()
    await pause(page, 1500)
    if (round === 1) await page.screenshot({ path: path.join(ASSETS, 'quiz.png') })
    await choices.getByRole('button').nth(1).click()
    await pause(page, 700)
    expect((await page.request.get('/dev/quiz?action=answer&choice=0')).ok()).toBe(true)
    await expect(page.getByTestId('quiz-reveal')).toBeVisible()
    await pause(page, 2200)
  }
  await keep(page, info, '2-quiz', from, Date.now() - t0)
})

/** The repository's social preview (GitHub Settings -> Social preview): the wordmark, the tagline and the player. */
test('social preview card', async ({ page }) => {
  const dataUrl = (file: string, type: string) => `data:${type};base64,${readFileSync(file).toString('base64')}`
  const font = dataUrl(path.resolve(import.meta.dirname, '../../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'), 'font/woff2')
  const icon = dataUrl(path.join(ASSETS, 'icon.png'), 'image/png')
  const player = dataUrl(path.join(ASSETS, 'now-playing.png'), 'image/png')
  const quiz = dataUrl(path.join(ASSETS, 'quiz.png'), 'image/png')
  await page.setViewportSize({ width: 1280, height: 640 })
  await page.goto('about:blank')
  await page.setContent(`<!doctype html><html><head><style>
    @font-face { font-family: Geist; src: url(${font}) format('woff2'); font-weight: 100 900; }
    * { margin: 0; box-sizing: border-box; }
    body { width: 1280px; height: 640px; overflow: hidden; position: relative; font-family: Geist, sans-serif; color: #f4f4f6;
      background: radial-gradient(60% 80% at 85% 30%, rgb(109 74 255 / 0.38), transparent 70%),
                  radial-gradient(40% 60% at 70% 100%, rgb(214 51 132 / 0.22), transparent 70%), #0e0e11; }
    .mark { position: absolute; left: 76px; top: 70px; width: 270px; height: 140px; overflow: hidden; }
    .mark img { position: absolute; width: 360px; left: -48px; top: -110px; }
    h1 { position: absolute; left: 80px; top: 236px; width: 560px; font-size: 68px; line-height: 1.05; font-weight: 700; letter-spacing: -0.02em; }
    h1 span { color: #a593ff; }
    p { position: absolute; left: 80px; top: 410px; width: 520px; font-size: 25px; line-height: 1.4; color: #b9b9c6; }
    .shot { position: absolute; border-radius: 14px; box-shadow: 0 30px 80px rgb(0 0 0 / 0.6), 0 0 0 1px rgb(255 255 255 / 0.08); }
    .player { left: 690px; top: 70px; width: 720px; }
    .quiz { left: 640px; top: 350px; width: 380px; }
  </style></head><body>
    <div class="mark"><img src="${icon}" alt=""></div>
    <h1>Listen together.<br><span>Guess together.</span></h1>
    <p>A self-hosted Discord music bot with an immersive web player and a music quiz for the whole voice channel.</p>
    <img class="shot player" src="${player}" alt="">
    <img class="shot quiz" src="${quiz}" alt="">
  </body></html>`)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: path.join(ASSETS, 'social-preview.png') })
})
