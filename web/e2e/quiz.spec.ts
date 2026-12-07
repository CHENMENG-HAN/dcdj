import { type Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { GUILD, openHome, post, queueSongs, resetBackend } from './helpers.ts'

// The music quiz (M25a) against the fake backend: the bot's real quiz engine on the simulated player, with shorter
// countdown and reveal (FAKE_QUIZ_FAST). https://example.test/quiz-mix resolves to songs with clean artist / title
// metadata; /dev/quiz makes Aiko (a fake member in the bot's channel) join and answer.

const QUIZ_LINK = 'https://example.test/quiz-mix'

test.beforeEach(async ({ page }) => {
  await resetBackend(page)
})

test.afterEach(async ({ page }) => {
  await page.request.get('/dev/quiz?action=end')
  await page.request.get('/dev/perms?others=0')
})

// The quiz theater is a full-window modal: the player bar stays mounted behind it (hidden from the accessibility tree).
const playerBar = (page: Page) => page.getByRole('region', { name: '播放器', includeHidden: true })

test('a whole game: lobby, five rounds against a rival, results, then the music that was playing comes back', async ({ page }) => {
  await queueSongs(page, 'c3') // 祈りの唄: playing before the game
  await page.request.get('/dev/perms?others=1') // Aiko is in the bot's voice channel
  await page.goto(`/g/${GUILD}/quiz`)
  await expect(page.getByTestId('quiz-theater')).toBeVisible()
  await expect(page.getByRole('heading', { name: '猜歌派對' })).toBeVisible()

  await page.getByRole('radio', { name: '外部連結' }).click()
  await page.getByRole('textbox', { name: '播放清單連結' }).fill(QUIZ_LINK)
  await page.getByRole('radio', { name: '5 題', exact: true }).click()
  await page.getByRole('radio', { name: '10 秒', exact: true }).click()
  await page.getByRole('button', { name: '開房間' }).click()

  await expect(page.getByRole('heading', { name: '等待開始' })).toBeVisible()
  expect((await page.request.get('/dev/quiz?action=join')).ok()).toBe(true)
  const roster = page.getByRole('region', { name: /已加入玩家/ })
  await expect(roster).toContainText('Aiko 愛子')
  await page.getByRole('button', { name: '開始猜歌' }).click()

  for (let round = 1; round <= 5; round++) {
    await expect(page.getByRole('heading', { name: `第 ${round} / 5 題` })).toBeVisible()
    const choices = page.getByRole('group', { name: '選項' })
    await expect(choices.getByRole('button')).toHaveCount(4)
    await expect(choices.getByRole('button').first()).toBeEnabled()
    if (round === 1) {
      // The game owns the player: the song is masked and the controls are off.
      await expect(playerBar(page)).toContainText('猜歌進行中')
      await expect(playerBar(page).getByRole('button', { name: '暫停', includeHidden: true })).toBeDisabled()
    }
    await page.keyboard.press('2')
    await expect(choices.getByRole('button', { pressed: true })).toHaveCount(1)
    expect((await page.request.get('/dev/quiz?action=answer&choice=0')).ok()).toBe(true)
    // Both answered: the reveal shows the song and who picked what.
    await expect(page.getByTestId('quiz-reveal')).toBeVisible()
    await expect(page.getByText(/^選這個的人:/).first()).toBeVisible()
  }

  await expect(page.getByRole('heading', { name: '本局結算' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '本局歌單(5 首)' })).toBeAttached()
  await expect(page.getByRole('list', { name: '本局歌單(5 首)' }).getByRole('listitem')).toHaveCount(5)

  // The quiz is in the ranking.
  const board = (await (await page.request.get(`/api/g/${GUILD}/quiz/leaderboard`)).json()) as { items: { user: { id: string } }[] }
  expect(board.items).toHaveLength(2)

  // What was playing before is given back.
  await expect(playerBar(page)).toContainText('祈りの唄')
  await page.getByRole('button', { name: '再開一局' }).click()
  await expect(page.getByRole('heading', { name: '猜歌派對' })).toBeVisible()
  // The back button leaves the theater for the server's home.
  await page.getByRole('button', { name: '返回主畫面' }).click()
  await expect(page.getByTestId('quiz-theater')).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}$`))
})

test('other pages show that a game is open and lead to it; the quiz tab of the charts ranks the players', async ({ page }) => {
  await openHome(page)
  expect((await post(page, `/api/g/${GUILD}/quiz`, { source: 'url', url: QUIZ_LINK, rounds: 5 })).status()).toBe(201)

  const banner = page.getByRole('status').filter({ hasText: '猜歌進行中' })
  await expect(banner).toBeVisible()
  await banner.getByRole('button', { name: '前往加入' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${GUILD}/quiz$`))
  await expect(page.getByRole('heading', { name: '等待開始' })).toBeVisible()
  await page.getByRole('button', { name: '結束遊戲' }).click()
  await expect(page.getByRole('heading', { name: '猜歌派對' })).toBeVisible()

  await page.keyboard.press('g')
  await page.keyboard.press('c')
  // The theater's setup (with its 猜歌名 / 猜歌手 radios) lingers during its exit transition.
  await expect(page.getByTestId('quiz-theater')).toBeHidden()
  await page.getByRole('radio', { name: '猜歌', exact: true }).click()
  await expect(page.getByRole('table', { name: '猜歌排行' }).or(page.getByText('還沒有人玩過猜歌'))).toBeVisible()
})
