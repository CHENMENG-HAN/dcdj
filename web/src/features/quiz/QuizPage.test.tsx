import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import type { QuizState } from '@/types.ts'
import { QuizPage, type QuizActions } from './QuizPage.tsx'

vi.mock('@/hooks/usePlaylists.ts', () => ({
  usePlaylists: () => ({
    status: 'ready',
    data: {
      playlists: [{ id: '7', name: 'Road trip', trackCount: 12 }],
      limits: {},
    },
    reload: () => {},
  }),
}))
vi.mock('@/hooks/useShared.ts', () => ({
  useSharedPlaylists: () => ({
    status: 'ready',
    data: [
      {
        id: 'fav:2',
        kind: 'favorites',
        name: '',
        trackCount: 5,
        mine: false,
        owner: { id: '2', name: 'Aiko' },
      },
    ],
    reload: () => {},
  }),
}))
vi.mock('@/hooks/useRadioStations.ts', () => ({
  useRadioStations: () => [
    {
      id: 'lofi',
      name: { en: 'Lo-fi', 'zh-TW': 'Lo-fi' },
      colors: ['#000000', '#ffffff'],
      icon: 'radio',
      available: true,
    },
  ],
}))

const ME = '1'
const now = Date.now()

const base: QuizState = {
  id: 'g1',
  phase: 'lobby',
  hostId: ME,
  settings: { rounds: 10, answerSeconds: 15, mode: 'mixed' },
  sourceLabel: 'Quiz Mix',
  total: 10,
  ready: 4,
  canStart: true,
  round: 0,
  countdownEndsAt: null,
  question: null,
  reveal: null,
  results: null,
  players: [
    {
      id: ME,
      name: 'Mei',
      points: 1200,
      streak: 2,
      lastGain: 0,
      answered: false,
    },
    {
      id: '2',
      name: 'Aiko',
      points: 800,
      streak: 0,
      lastGain: 0,
      answered: true,
    },
  ],
}

const choices = [
  { title: 'Midnight Ferry', artist: 'Neon Harbor' },
  { title: 'Glass Tide', artist: 'Neon Harbor' },
  { title: 'Orbiting Home', artist: 'Paper Comets' },
  { title: 'Copper Moon', artist: 'Velvet Static' },
]

function setup(
  quiz: QuizState | null,
  over: {
    myAnswer?: number | null
    blockedReason?: string | null
    createBlockedReason?: string | null
  } = {},
) {
  const actions: QuizActions = {
    create: vi.fn(async () => undefined),
    join: vi.fn(async () => undefined),
    start: vi.fn(async () => undefined),
    end: vi.fn(async () => undefined),
    answer: vi.fn(),
  }
  const onLeave = vi.fn()
  render(
    <QuizPage
      guildId="g"
      viewerId={ME}
      quiz={quiz}
      serverOffset={0}
      myAnswer={over.myAnswer ?? null}
      blockedReason={over.blockedReason ?? null}
      createBlockedReason={over.createBlockedReason ?? null}
      onLeave={onLeave}
      actions={actions}
    />,
  )
  return { actions, onLeave }
}

describe('QuizPage: the theater', () => {
  it('is a full-window stage that leaves with the back button or Esc', async () => {
    const { onLeave } = setup(null)
    expect(screen.getByTestId('quiz-theater')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '返回主畫面' }))
    expect(onLeave).toHaveBeenCalledOnce()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(onLeave).toHaveBeenCalledTimes(2))
  })
})

describe('QuizPage: setting up a game', () => {
  it('opens a lobby with the chosen source and settings', async () => {
    const { actions } = setup(null)
    await userEvent.click(screen.getByRole('radio', { name: '歌單與收藏' }))
    await userEvent.click(screen.getByRole('radio', { name: '5 題' }))
    await userEvent.click(screen.getByRole('radio', { name: '猜歌手' }))
    await userEvent.click(screen.getByRole('radio', { name: '前奏' }))
    expect(screen.getByTitle('我喜歡的歌曲 / 5 題 / 15 秒 / 猜歌手 / 前奏')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '開房間' }))
    expect(actions.create).toHaveBeenCalledWith({ source: 'playlist', playlistId: `fav:${ME}` }, { rounds: 5, answerSeconds: 15, mode: 'intro', questionType: 'artist' })
  })

  it('offers only the four song pools (no DJ-Pick)', () => {
    setup(null)
    const pools = within(screen.getByRole('radiogroup', { name: '選擇題庫' })).getAllByRole('radio')
    expect(pools.map((r) => r.getAttribute('aria-label'))).toEqual(['伺服器熱門', '精選電台', '歌單與收藏', '外部連結'])
  })

  it('needs a link for the link source', async () => {
    const { actions } = setup(null)
    await userEvent.click(screen.getByRole('radio', { name: '外部連結' }))
    expect(screen.getByRole('button', { name: '開房間' })).toBeDisabled()
    await userEvent.type(screen.getByRole('textbox', { name: '播放清單連結' }), ' https://example.test/quiz-mix ')
    await userEvent.click(screen.getByRole('button', { name: '開房間' }))
    expect(actions.create).toHaveBeenCalledWith({ source: 'url', url: 'https://example.test/quiz-mix' }, { rounds: 10, answerSeconds: 15, mode: 'mixed', questionType: 'song' })
  })

  it('says why it cannot open a game', async () => {
    setup(null, { createBlockedReason: '只有 DJ 可以操作' })
    expect(screen.getByRole('button', { name: '開房間' })).toBeDisabled()
    expect(screen.getByRole('group', { name: '只有 DJ 可以操作' })).toBeInTheDocument()
  })

  it('lists liked songs, own playlists and what others shared', async () => {
    setup(null)
    await userEvent.click(screen.getByRole('radio', { name: '歌單與收藏' }))
    await userEvent.click(screen.getByRole('button', { name: /我喜歡的歌曲/ }))
    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['我喜歡的歌曲', 'Road trip', '我喜歡的歌曲(Aiko)'])
  })

  it('has no axe violations', async () => {
    setup(null)
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('QuizPage: lobby', () => {
  it('lets the host start once rounds are ready, and end the lobby', async () => {
    const { actions } = setup(base)
    expect(screen.getByRole('progressbar', { name: '準備題目 4/10' })).toBeInTheDocument()
    expect(screen.getByText('已就緒,可隨時開局')).toBeInTheDocument()
    const seats = within(screen.getByRole('region', { name: /已加入玩家/ })).getAllByRole('listitem')
    expect(seats).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: '開始猜歌' }))
    expect(actions.start).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: '結束遊戲' }))
    expect(actions.end).toHaveBeenCalledOnce()
  })

  it('offers others a join button and no host controls', async () => {
    const { actions } = setup({
      ...base,
      hostId: '2',
      players: [base.players[1]!],
    })
    expect(screen.queryByRole('button', { name: '開始猜歌' })).toBeNull()
    expect(screen.queryByRole('button', { name: '結束遊戲' })).toBeNull()
    expect(screen.getByText('等待房主開始')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '加入遊戲' }))
    expect(actions.join).toHaveBeenCalledOnce()
  })

  it('has no axe violations', async () => {
    setup(base)
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('QuizPage: a round', () => {
  const guessing: QuizState = {
    ...base,
    phase: 'guessing',
    round: 3,
    question: {
      choices,
      startedAt: now,
      endsAt: now + 15_000,
      answered: 1,
      eligible: 2,
    },
  }

  it('answers with a click or the keys 1 to 4', async () => {
    const { actions } = setup(guessing)
    expect(screen.getByRole('heading', { name: '第 3 / 10 題' })).toBeInTheDocument()
    await userEvent.keyboard('3')
    expect(actions.answer).toHaveBeenCalledWith(3, 2)
    await userEvent.click(screen.getByRole('button', { name: /Glass Tide/ }))
    expect(actions.answer).toHaveBeenCalledWith(3, 1)
  })

  it('shows the pick at once and locks the other choices', async () => {
    const { actions } = setup(guessing, { myAnswer: 1 })
    const picked = screen.getByRole('button', { name: /Glass Tide/ })
    expect(picked).toHaveAttribute('aria-pressed', 'true')
    expect(within(picked).getByText('已鎖定')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Midnight Ferry/ })).toBeDisabled()
    await userEvent.keyboard('1')
    expect(actions.answer).not.toHaveBeenCalled()
  })

  it('a spectator sees the choices but cannot answer, and can join from the header', async () => {
    const { actions } = setup({ ...guessing, players: [base.players[1]!] })
    expect(screen.getByText('加入遊戲才能作答')).toBeInTheDocument()
    await userEvent.keyboard('2')
    expect(actions.answer).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '加入遊戲' }))
    expect(actions.join).toHaveBeenCalledOnce()
  })

  it('shows the round in the header and opens the leaderboard drawer', async () => {
    const { actions } = setup(guessing)
    expect(screen.getByRole('heading', { name: /^第 \d+ \/ 10 題$/ })).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: '排行榜' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '排行榜' }))
    const drawer = screen.getByRole('complementary', { name: '排行榜' })
    expect(within(drawer).getByText('Aiko')).toBeInTheDocument()
    // The host ends the game from the drawer.
    await userEvent.click(within(drawer).getByRole('button', { name: '結束遊戲' }))
    expect(actions.end).toHaveBeenCalledOnce()
    // Esc closes the drawer before it would leave the theater.
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: '排行榜' })).toBeNull())
    expect(screen.getByTestId('quiz-theater')).toBeInTheDocument()
  })

  it('reveals the answer, who picked what and the points', async () => {
    setup({
      ...guessing,
      phase: 'reveal',
      reveal: {
        correct: 0,
        track: {
          title: 'Midnight Ferry',
          artist: 'Neon Harbor',
          url: 'https://example.test/quiz/q1',
          thumbnailUrl: '',
          durationMs: 180_000,
        },
        picks: [['2'], [ME], [], []],
        gains: { '2': 850 },
      },
    })
    expect(screen.getByTestId('quiz-reveal')).toHaveTextContent('Midnight Ferry')
    expect(screen.getByText('答錯了')).toBeInTheDocument() // my pick comes back from the picks after a reload
    expect(screen.getByRole('button', { name: /Glass Tide/ })).toHaveAttribute('aria-pressed', 'true')
    expect(within(screen.getByRole('button', { name: /^Midnight Ferry/ })).getByText('正解')).toBeInTheDocument()
    expect(screen.getByText('選這個的人:Aiko')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '排行榜' }))
    expect(within(screen.getByRole('complementary', { name: '排行榜' })).getByText('+850')).toBeInTheDocument()
  })

  it('has no axe violations while guessing', async () => {
    setup(guessing)
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('QuizPage: results', () => {
  const results: QuizState = {
    ...base,
    phase: 'results',
    round: 10,
    results: {
      fastest: { userId: '2', ms: 1830 },
      longestStreak: { userId: ME, streak: 4 },
      perfect: [],
      tracks: [
        {
          title: 'Midnight Ferry',
          artist: 'Neon Harbor',
          url: 'https://example.test/quiz/q1',
          thumbnailUrl: '',
          durationMs: 180_000,
        },
      ],
    },
  }

  it('shows the podium, the highlights and the songs; the host can start over', async () => {
    const { actions } = setup(results)
    expect(screen.getByRole('heading', { name: '本局結算' })).toBeInTheDocument()
    expect(screen.getByTitle('Aiko / 1.83 秒')).toBeInTheDocument()
    expect(screen.getByTitle('Mei / 4 題')).toBeInTheDocument()
    expect(screen.getByText('1,200 分')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '本局歌單(1 首)' })).toBeInTheDocument()
    // "New game" only takes this viewer back to the setup; the game's results stay for everybody else.
    await userEvent.click(screen.getByRole('button', { name: '再開一局' }))
    expect(screen.getByRole('heading', { name: '猜歌派對' })).toBeInTheDocument()
    expect(actions.end).not.toHaveBeenCalled()
  })

  it('has no axe violations', async () => {
    setup(results)
    expect(await axe(document.body)).toHaveNoViolations()
  })
})
