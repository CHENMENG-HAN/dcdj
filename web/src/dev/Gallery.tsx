import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  CopySimpleIcon,
  ListBulletsIcon,
  PlayIcon,
  RepeatIcon,
  ShuffleIcon,
  SkipForwardIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { LoginScreen } from '@/features/auth/LoginScreen.tsx'
import { GuildCard } from '@/features/guilds/GuildCard.tsx'
import { CoverWash } from '@/features/player/CoverWash.tsx'
import { FullScreenPlayer } from '@/features/player/FullScreenPlayer.tsx'
import { LyricsView } from '@/features/player/LyricsView.tsx'
import type { LyricsState } from '@/features/player/useLyrics.ts'
import { rememberUpNextOpen } from '@/features/player/upNextPref.ts'
import { NowPlayingCard } from '@/features/queue/NowPlayingCard.tsx'
import { QueueList } from '@/features/queue/QueueList.tsx'
import { QueuePage } from '@/features/queue/QueuePage.tsx'
import { SearchView, type SearchViewProps } from '@/features/search/SearchView.tsx'
import { trackKey } from '@/features/search/trackKey.ts'
import { PlayerBar } from '@/features/player/PlayerBar.tsx'
import type { PlayerActions } from '@/features/player/types.ts'
import type { PlayerState, RadioStation, SearchResult } from '@/types.ts'

const GALLERY_STATIONS: RadioStation[] = [
  { id: 'lofi', name: { en: 'Lo-fi', 'zh-TW': 'Lo-fi' }, colors: ['#7c6f9b', '#d8a48f', '#2f3e46'], icon: 'Coffee', available: true },
  { id: 'jazz', name: { en: 'Chill & Jazz', 'zh-TW': 'Chill／爵士' }, colors: ['#b7791f', '#1e3a5f', '#e2c290'], icon: 'MoonStars', available: true },
  { id: 'anime', name: { en: 'Anime', 'zh-TW': '動漫' }, colors: ['#ef4444', '#f97316', '#1e1b4b'], icon: 'Television', available: false },
]
import { Banner } from '@/ui/Banner.tsx'
import { Button, type ButtonSize, type ButtonVariant } from '@/ui/Button.tsx'
import { CardRow } from '@/ui/CardRow.tsx'
import { useReducedMotion } from 'motion/react'
import { Cover } from '@/ui/Cover.tsx'
import { FxCanvas } from '@/ui/FxCanvas.tsx'
import { DEMO_COLORS } from '@/lib/fx/palette.ts'
import { FX_STYLE_IDS, type CanvasFxStyle } from '@/lib/fx/types.ts'
import { EmptyState } from '@/ui/EmptyState.tsx'
import { ErrorState } from '@/ui/ErrorState.tsx'
import { FavoritesCover } from '@/ui/FavoritesCover.tsx'
import { HeartButton } from '@/ui/HeartButton.tsx'
import { IconButton } from '@/ui/IconButton.tsx'
import { Kbd } from '@/ui/Kbd.tsx'
import { Requester } from '@/ui/Requester.tsx'
import { Menu } from '@/ui/Menu.tsx'
import { PlaylistCard } from '@/ui/PlaylistCard.tsx'
import { PlaylistCover } from '@/ui/PlaylistCover.tsx'
import { RadioCard } from '@/ui/RadioCard.tsx'
import { QuizChoice } from '@/ui/QuizChoice.tsx'
import { RadioMenu } from '@/ui/RadioMenu.tsx'
import { Skeleton } from '@/ui/Skeleton.tsx'
import { SongCard } from '@/ui/SongCard.tsx'
import { Slider } from '@/ui/Slider.tsx'
import { showToast, ToastRegion } from '@/ui/Toast.tsx'
import { Tooltip } from '@/ui/Tooltip.tsx'
import { ConfirmDialog, DisabledReason, NumberField, SegmentedControl, Select, Switch, Tab, TabList, TabPanel, Tabs } from '@/ui/index.ts'

import { TrackList, TrackRow } from '@/ui/TrackRow.tsx'

/**
 * Development-only component gallery (/dev/gallery). Every ui/ component in every state, in light
 * and dark side by side. Hover, pressed and focus are real states you can try with the mouse and
 * keyboard; the "forced" rows pin them on so they can be compared at a glance.
 */

const COVER =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#6d4aff"/><circle cx="4" cy="4" r="2" fill="#a593ff"/></svg>',
  )

type ForcedState = 'hovered' | 'pressed' | 'focus-visible'

/** Pins a React Aria state attribute on the first interactive element inside, to show it statically. */
function Forced({ state, children }: { state: ForcedState; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = ref.current?.querySelector('button, [role="row"]')
    el?.setAttribute(`data-${state}`, 'true')
  }, [state])
  return (
    <span ref={ref} className="contents">
      {children}
    </span>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="w-28 shrink-0 text-xs text-text-subtle">{label}</span>
      {children}
    </div>
  )
}

const GALLERY_RESULTS: SearchResult[] = [
  { id: 's1', title: 'Horimiya OP Full / Yoh Kamiyama - Iro Kousui / a title that is far too long to fit on one line', url: 'https://example.test/s1', durationMs: 288_000, channel: 'Anime Lyrics', thumbnailUrl: COVER },
  { id: 's2', title: '【無職轉生】第二季 OP「Longman - Spiral」', url: 'https://example.test/s2', durationMs: 231_000, channel: '動漫歌詞庫' },
  { id: 's3', title: 'Lofi Hip Hop Mix - Beats to Relax', url: 'https://example.test/s3', durationMs: 45_000, channel: 'Lofi Girl' },
  { id: 's4', title: 'Lofi Jazz Cafe - Rainy Night', url: 'https://example.test/s4', durationMs: 203_000, channel: 'Chillhop Music' },
]

const searchNoop = () => {}
const searchBase: SearchViewProps = {
  variant: 'palette',
  text: 'lofi',
  onTextChange: searchNoop,
  state: { status: 'ready', query: 'lofi', results: GALLERY_RESULTS },
  secondsLeft: 0,
  stale: false,
  recents: [],
  queued: new Set(),
  selected: new Set(),
  added: new Set(),
  pending: new Set(),
  urlAdded: false,
  urlPending: false,
  blockedReason: null,
  busy: false,
  onSubmit: searchNoop,
  onPickRecent: searchNoop,
  onRemoveRecent: searchNoop,
  onAddResult: searchNoop,
  onToggleResult: searchNoop,
  onAddSelected: searchNoop,
  onSelectAll: searchNoop,
  onClearSelection: searchNoop,
  onAddUrl: searchNoop,
  onEscape: searchNoop,
}

/** One search state in a palette-shaped frame. */
function SearchFrame({ label, ...props }: Partial<SearchViewProps> & { label: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-text-subtle">{label}</span>
      <div className="flex max-h-112 w-160 max-w-full flex-col overflow-hidden rounded-lg bg-overlay shadow-popover">
        <SearchView {...searchBase} {...props} />
      </div>
    </div>
  )
}

const variants: ButtonVariant[] = ['primary', 'secondary', 'ghost', 'danger']
const sizes: ButtonSize[] = ['sm', 'md', 'lg']

function ButtonStates({ variant }: { variant: ButtonVariant }) {
  return (
    <Row label={variant}>
      <Button variant={variant}>Default</Button>
      <Forced state="hovered">
        <Button variant={variant}>Hover</Button>
      </Forced>
      <Forced state="pressed">
        <Button variant={variant}>Pressed</Button>
      </Forced>
      <Forced state="focus-visible">
        <Button variant={variant}>Focus</Button>
      </Forced>
      <Button variant={variant} isDisabled>
        Disabled
      </Button>
      <Button variant={variant} isPending>
        Loading
      </Button>
    </Row>
  )
}

const noop = () => {}

const LYRIC_LINES = ['夜空を見上げて', 'ただ君を想う', 'Walking in the quiet rain', '', '遠い星の声が聞こえる', '明日もきっと', 'もう一度だけ', 'この歌を'].map((text, i) => ({ timeMs: 4000 + i * 5000, text }))
const LYRICS_STATES: { label: string; state: LyricsState; canSeek: boolean }[] = [
  { label: 'synced, mid-song', canSeek: true, state: { kind: 'ready', lyrics: { trackId: 'a', url: 'https://example.test/a', status: 'synced', lines: LYRIC_LINES, match: { trackName: 'Night Sky', artistName: 'Some Band' } } } },
  { label: 'synced, no permission (plain text)', canSeek: false, state: { kind: 'ready', lyrics: { trackId: 'a', url: 'https://example.test/a', status: 'synced', lines: LYRIC_LINES } } },
  { label: 'plain (unsynced)', canSeek: true, state: { kind: 'ready', lyrics: { trackId: 'b', url: 'https://example.test/b', status: 'plain', plain: 'First verse line one\nFirst verse line two\n\nChorus line one\nChorus line two', match: { trackName: 'Night Sky', artistName: 'Some Band' } } } },
  { label: 'instrumental', canSeek: true, state: { kind: 'ready', lyrics: { trackId: 'c', url: 'https://example.test/c', status: 'instrumental' } } },
  { label: 'none', canSeek: true, state: { kind: 'ready', lyrics: { trackId: 'd', url: 'https://example.test/d', status: 'none' } } },
  { label: 'loading', canSeek: true, state: { kind: 'loading' } },
  { label: 'error', canSeek: true, state: { kind: 'error' } },
  { label: 'nothing playing', canSeek: true, state: { kind: 'nothing' } },
]

const actions: PlayerActions = { togglePause: noop, skip: noop, previous: noop, shuffle: noop, setLoop: noop, setAutoplay: noop, seek: noop, remove: noop }
const playing: PlayerState = {
  current: {
    id: 'a',
    title: 'Never Gonna Give You Up',
    url: 'https://example.test/a',
    durationMs: 213_000,
    requestedBy: { id: 'u', name: 'Rin' },
    channel: 'Rick Astley',
    thumbnailUrl: COVER,
  },
  positionMs: 42_000,
  paused: false,
  loop: 'track',
  volume: 80,
  queue: [],
}
const queued = (n: number, title?: string): PlayerState['queue'] =>
  Array.from({ length: n }, (_, i) => ({
    id: `q${i}`,
    title: title ?? ['Lofi Hip Hop Mix - Beats to Relax', '夜に駆ける', 'Blinding Lights', '周杰倫 - 稻香'][i % 4]!,
    url: `https://example.test/q${i}`,
    durationMs: i === 2 ? 0 : 150_000 + i * 31_000,
    requestedBy: { id: `u${i}`, name: ['Rin', 'Mei', '一個名字很長很長的使用者'][i % 3]!, ...(i === 0 ? { avatarUrl: COVER } : {}) },
    channel: ['Lofi Girl', 'YOASOBI', 'The Weeknd', 'JayChouVEVO'][i % 4],
    thumbnailUrl: i % 2 === 0 ? COVER : undefined,
  }))
const longTitle = 'Never Gonna Give You Up (Official Music Video) - a title that is far too long to fit on one line of the queue'

/** A reorderable queue: moves apply to local state after a short delay, like the server's echo. */
function ReorderDemo({ variant }: { variant?: 'page' | 'compact' }) {
  const [queue, setQueue] = useState(() => queued(5))
  const [log, setLog] = useState('drag a row or its handle, or press Ctrl+Up / Ctrl+Down on a focused row')
  const onMove = async (from: number, to: number, trackId: string) => {
    setLog(`move({ from: ${from}, to: ${to}, trackId: '${trackId}' })`)
    await new Promise((resolve) => setTimeout(resolve, 250))
    setQueue((cur) => {
      const next = cur.slice()
      next.splice(to - 1, 0, ...next.splice(from - 1, 1))
      return next
    })
    return true
  }
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-text-subtle">{log}</span>
      <QueueList variant={variant} queue={queue} disabled={false} onRemove={noop} onMove={onMove} aria-label="Reorderable queue" />
    </div>
  )
}
const idle: PlayerState = { ...playing, current: null }
const HUES = [0, 40, 90, 150, 200, 250, 300, 340]

/** Settings controls: switch, select, number box, segmented control, tabs, confirm dialog, and the disabled-with-reason wrapper. */
function SettingsControlsDemo() {
  const [on, setOn] = useState(true)
  const [pick, setPick] = useState('a')
  const [seg, setSeg] = useState('system')
  const [n, setN] = useState(100)
  const [tab, setTab] = useState('one')
  const [confirm, setConfirm] = useState(false)
  const options = [
    { id: 'a', label: 'DJ', leading: <span aria-hidden className="size-3 rounded-full bg-danger" /> },
    { id: 'b', label: 'Members', leading: <span aria-hidden className="size-3 rounded-full bg-text-subtle" /> },
  ]
  return (
    <>
      <Row label="Switch">
        <Switch aria-label="Autoplay (gallery)" isSelected={on} onChange={setOn} />
        <Switch aria-label="Off (gallery)" />
        <Switch aria-label="Disabled (gallery)" isDisabled />
        <Switch aria-label="Disabled on (gallery)" isDisabled defaultSelected />
      </Row>
      <Row label="Select">
        <Select aria-label="Role (gallery)" className="w-48" options={options} value={pick} onChange={setPick} />
        <Select aria-label="Role disabled (gallery)" className="w-48" options={options} value="b" onChange={setPick} isDisabled />
      </Row>
      <Row label="NumberField">
        <NumberField aria-label="Queue limit (gallery)" className="w-36" suffix="songs" value={n} onChange={setN} />
        <NumberField aria-label="Invalid (gallery)" className="w-36" suffix="songs" value={0} onChange={() => {}} isInvalid />
      </Row>
      <Row label="Segmented">
        <SegmentedControl
          aria-label="Theme (gallery)"
          options={[{ id: 'system', label: 'Match system' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]}
          value={seg}
          onChange={setSeg}
        />
      </Row>
      <Row label="Tabs">
        <div className="w-96">
          <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))}>
            <TabList aria-label="Sections (gallery)">
              <Tab id="one">Personal</Tab>
              <Tab id="two">Server</Tab>
            </TabList>
            <TabPanel id="one">First panel</TabPanel>
            <TabPanel id="two">Second panel</TabPanel>
          </Tabs>
        </div>
      </Row>
      <Row label="ConfirmDialog">
        <Button onPress={() => setConfirm(true)}>Open</Button>
        <ConfirmDialog isOpen={confirm} onOpenChange={setConfirm} title="Make the bot leave Lab?" description="This cannot be undone from here." confirmLabel="Leave server" tone="danger" onConfirm={() => setConfirm(false)} />
      </Row>
      <Row label="DisabledReason">
        <DisabledReason reason="Only DJs can do this" className="rounded-full">
          <IconButton isDisabled aria-label="Shuffle (gallery)">
            <ShuffleIcon aria-hidden />
          </IconButton>
        </DisabledReason>
      </Row>
      <Row label="Requester">
        <Requester member={{ id: 'u1', name: 'Mei' }} className="w-40" />
        <Requester member={{ id: 'autoplay', name: 'Autoplay' }} className="w-40" />
      </Row>
    </>
  )
}

function Panel({ theme }: { theme: 'light' | 'dark' }) {
  const [fullscreen, setFullscreen] = useState(false)
  const reducedMotion = useReducedMotion() === true
  return (
    <div data-theme={theme} className="flex flex-col gap-8 rounded-lg border border-border bg-bg p-6 text-text">
      <h1 className="text-xl font-semibold">{theme === 'light' ? 'Light' : 'Dark'}</h1>

      <Section title="Button">
        {variants.map((v) => (
          <ButtonStates key={v} variant={v} />
        ))}
        <Row label="sizes">
          {sizes.map((s) => (
            <Button key={s} size={s} variant="primary">
              {s}
            </Button>
          ))}
          {sizes.map((s) => (
            <Button key={s} size={s} iconOnly aria-label={`Copy (${s})`}>
              <CopySimpleIcon aria-hidden />
            </Button>
          ))}
        </Row>
        <Row label="error">
          <Button variant="danger" iconOnly aria-label="Delete">
            <TrashIcon aria-hidden />
          </Button>
          <Button variant="danger">Remove</Button>
        </Row>
      </Section>

      <Section title="IconButton">
        <Row label="default">
          <IconButton aria-label="Shuffle">
            <ShuffleIcon aria-hidden />
          </IconButton>
          <Forced state="hovered">
            <IconButton aria-label="Hover">
              <SkipForwardIcon aria-hidden weight="fill" />
            </IconButton>
          </Forced>
          <Forced state="pressed">
            <IconButton aria-label="Pressed">
              <SkipForwardIcon aria-hidden weight="fill" />
            </IconButton>
          </Forced>
          <Forced state="focus-visible">
            <IconButton aria-label="Focus">
              <SkipForwardIcon aria-hidden weight="fill" />
            </IconButton>
          </Forced>
          <IconButton aria-label="Toggled" pressed>
            <RepeatIcon aria-hidden />
          </IconButton>
          <IconButton aria-label="Disabled" isDisabled>
            <SkipForwardIcon aria-hidden weight="fill" />
          </IconButton>
        </Row>
        <Row label="primary">
          <IconButton tone="primary" size="lg" aria-label="Play">
            <PlayIcon aria-hidden weight="fill" />
          </IconButton>
          <Forced state="hovered">
            <IconButton tone="primary" size="lg" aria-label="Play (hover)">
              <PlayIcon aria-hidden weight="fill" />
            </IconButton>
          </Forced>
          <Forced state="focus-visible">
            <IconButton tone="primary" size="lg" aria-label="Play (focus)">
              <PlayIcon aria-hidden weight="fill" />
            </IconButton>
          </Forced>
          <IconButton tone="primary" size="lg" aria-label="Play (disabled)" isDisabled>
            <PlayIcon aria-hidden weight="fill" />
          </IconButton>
        </Row>
      </Section>

      <Section title="Tooltip and Kbd">
        <Row label="tooltip">
          <Tooltip content="Play" shortcut="Space">
            <Button>Hover or focus me</Button>
          </Tooltip>
          <Kbd>/</Kbd>
          <Kbd>Ctrl+K</Kbd>
          <Kbd>Shift+←</Kbd>
        </Row>
      </Section>

      <Section title="Slider">
        <Row label="default">
          <div className="w-64">
            <Slider aria-label="Volume" defaultValue={40} />
          </div>
        </Row>
        <Row label="valuetext">
          <div className="w-64">
            <Slider aria-label="Progress" defaultValue={42} aria-valuetext="0 分 42 秒,共 3 分 51 秒" />
          </div>
        </Row>
        <Row label="disabled">
          <div className="w-64">
            <Slider aria-label="Volume (disabled)" defaultValue={40} isDisabled />
          </div>
        </Row>
      </Section>

      <Section title="Slider (vertical)">
        <Row label="default, 120px">
          <div className="h-30">
            <Slider aria-label="Volume (vertical)" orientation="vertical" defaultValue={60} minValue={0} maxValue={150} />
          </div>
          <div className="h-30">
            <Slider aria-label="Volume (vertical, disabled)" orientation="vertical" defaultValue={60} minValue={0} maxValue={150} isDisabled />
          </div>
        </Row>
      </Section>

      <Section title="Settings controls">
        <SettingsControlsDemo />
      </Section>

      <Section title="Menu">
        <Row label="menu">
          <Menu
            aria-label="Server"
            trigger={<Button>Open menu</Button>}
            items={[
              { id: 'a', label: 'Alpha', icon: <ListBulletsIcon aria-hidden />, shortcut: 'G Q' },
              { id: 'b', label: 'Beta (disabled)', isDisabled: true },
              { id: 'c', label: 'Remove', tone: 'danger', icon: <TrashIcon aria-hidden />, separatorBefore: true },
            ]}
          />
          <span className="text-xs text-text-subtle">popovers render in the page theme</span>
        </Row>
        <Row label="submenu">
          <Menu
            aria-label="Add to playlist (gallery)"
            trigger={<Button>Open menu with a submenu</Button>}
            items={[
              { id: 'a', label: 'Add to queue', icon: <ListBulletsIcon aria-hidden /> },
              {
                id: 'playlist',
                label: 'Add to playlist',
                separatorBefore: true,
                submenu: {
                  label: 'Playlists (gallery)',
                  items: [
                    { id: 'new', label: 'New playlist…' },
                    { id: 'p1', label: 'Lofi 收藏', hint: '6 songs' },
                    { id: 'p2', label: '動漫 OP', hint: '4 songs' },
                  ],
                },
              },
            ]}
          />
          <span className="text-xs text-text-subtle">a row with a submenu opens it with the arrow key or on hover</span>
        </Row>
      </Section>

      <Section title="Toast">
        <Row label="trigger">
          <Button onPress={() => showToast({ message: '已加入《Never Gonna Give You Up》', tone: 'success' })}>Success</Button>
          <Button onPress={() => showToast({ message: '你必須和我在同一個語音頻道才能使用這個指令。', tone: 'error' })}>
            Error
          </Button>
          <Button onPress={() => showToast({ message: '連線已恢復' })}>Info</Button>
          <Button onPress={() => showToast({ message: '已清空 3 首', tone: 'success', action: { label: '復原', onAction: noop } }, 5000)}>With action</Button>
        </Row>
      </Section>

      <Section title="Banner">
        <Banner>加入語音頻道才能控制播放</Banner>
        <Banner tone="info">重新連線中…</Banner>
        <Banner action={{ label: '重試', onPress: () => {} }}>無法連線到伺服器</Banner>
      </Section>

      <Section title="QuizChoice">
        <div className="grid max-w-xl grid-cols-2 gap-3">
          <QuizChoice index={1} title="Midnight Ferry" subtitle="Neon Harbor" state="open" picked={false} onPress={() => {}} />
          <QuizChoice index={2} title="午後的汽水" subtitle="晴天製造所" state="picked" picked onPress={() => {}} />
          <QuizChoice index={3} title="Orbiting Home" subtitle="Paper Comets" state="correct" picked={false} onPress={() => {}} />
          <QuizChoice index={4} title="A very long song title that has to wrap onto a second line" subtitle="Velvet Static" state="wrong" picked onPress={() => {}} />
        </div>
      </Section>

      <Section title="EmptyState and ErrorState">
        <EmptyState
          icon={<ListBulletsIcon />}
          title="佇列是空的"
          description="搜尋歌曲或貼上網址,就能加進佇列。"
          action={<Button variant="primary">搜尋歌曲</Button>}
        />
        <ErrorState onRetry={() => {}} />
      </Section>

      <Section title="Player bar">
        <div className="overflow-hidden rounded-lg border border-border">
          <PlayerBar player={playing} disabled={false} actions={actions} onExpand={noop} />
        </div>
        <div className="overflow-hidden rounded-lg border border-border">
          <PlayerBar player={{ ...playing, paused: true, loop: 'queue' }} disabled actions={actions} onExpand={noop} />
        </div>
        <div className="overflow-hidden rounded-lg border border-border">
          <PlayerBar player={idle} disabled={false} actions={actions} onExpand={noop} />
        </div>
      </Section>

      <Section title="Full-screen player">
        <Row label="open">
          <Button
            onPress={() => {
              rememberUpNextOpen(true)
              setFullscreen(true)
            }}
          >
            Panel expanded
          </Button>
          <Button
            onPress={() => {
              rememberUpNextOpen(false)
              setFullscreen(true)
            }}
          >
            Panel collapsed
          </Button>
          <span className="text-xs text-text-subtle">a modal in the page theme: Esc or 收合 closes it; Q toggles the panel and is remembered (these buttons overwrite it)</span>
        </Row>
        {fullscreen ? (
          <FullScreenPlayer
            player={{ ...playing, queue: queued(4) }}
            disabled={false}
            actions={actions}
            onClose={() => setFullscreen(false)}
            upNext={<QueueList variant="compact" queue={queued(4)} disabled={false} onRemove={noop} aria-label="Up next" />}
          />
        ) : null}
      </Section>

      <Section title="Lyrics view">
        <span className="text-xs text-text-subtle">the full-screen player's lyrics tab (docs/features/lyrics.md); the synced one is paused mid-song, so the active line is the second one</span>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {LYRICS_STATES.map(({ label, state, canSeek }) => (
            <div key={label} className="flex flex-col gap-2">
              <span className="text-xs text-text-subtle">{label}</span>
              <div className="flex h-96 flex-col overflow-hidden rounded-lg border border-border bg-surface-1/50">
                <LyricsView state={state} onRetry={noop} onReport={noop} positionMs={12_000} paused canSeek={canSeek} onSeek={noop} />
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Queue page">
        <Row label="playing">
          <span className="text-xs text-text-subtle">now-playing card and up-next list, with a requester avatar, an unknown duration and long names</span>
        </Row>
        <div className="rounded-lg border border-border p-4">
          <QueuePage player={{ ...playing, queue: queued(4) }} disabled={false} onRemove={noop} />
        </div>
        <Row label="paused">
          <span className="text-xs text-text-subtle">static equalizer, "已暫停"</span>
        </Row>
        <div className="rounded-lg border border-border p-4">
          <QueuePage player={{ ...playing, paused: true, queue: queued(2) }} disabled={false} onRemove={noop} />
        </div>
        <Row label="empty">
          <span className="text-xs text-text-subtle">nothing after the current track</span>
        </Row>
        <div className="rounded-lg border border-border p-4">
          <QueuePage player={playing} disabled={false} onRemove={noop} />
        </div>
        <Row label="long titles">
          <span className="text-xs text-text-subtle">one line: the card title scrolls by itself, a row title while hovered or focused</span>
        </Row>
        <div className="rounded-lg border border-border p-4">
          <QueuePage
            player={{ ...playing, current: { ...playing.current!, title: longTitle }, queue: queued(2, longTitle) }}
            disabled={false}
            onRemove={noop}
          />
        </div>
        <Row label="blocked">
          <span className="text-xs text-text-subtle">remove buttons disabled, list still navigable</span>
        </Row>
        <div className="rounded-lg border border-border p-4">
          <QueuePage player={{ ...playing, queue: queued(3) }} disabled onRemove={noop} />
        </div>
        <Row label="pending removal">
          <span className="text-xs text-text-subtle">second row dimmed, its button spins</span>
        </Row>
        <div className="flex flex-col gap-4 rounded-lg border border-border p-4">
          <NowPlayingCard current={playing.current!} next={queued(1)[0]} positionMs={42_000} paused={false} />
          <QueueList queue={queued(3)} disabled={false} onRemove={noop} onMove={noop} onJump={noop} pendingIndex={1} aria-label="Pending removal" />
        </div>
        <Row label="compact">
          <span className="text-xs text-text-subtle">the full-screen player's panel</span>
        </Row>
        <div className="max-w-sm rounded-lg border border-border p-2">
          <QueueList variant="compact" queue={queued(3)} disabled={false} onRemove={noop} onMove={noop} onJump={noop} aria-label="Compact queue" />
        </div>
        <Row label="reorderable">
          <span className="text-xs text-text-subtle">drag handle on hover or focus, accent drop line, Ctrl+Up / Ctrl+Down; the list moves at once and the "server" confirms after 250ms</span>
        </Row>
        <div className="rounded-lg border border-border p-4">
          <ReorderDemo />
        </div>
        <div className="max-w-sm rounded-lg border border-border p-2">
          <ReorderDemo variant="compact" />
        </div>
        <Row label="reorder blocked">
          <span className="text-xs text-text-subtle">no handles, no dragging</span>
        </Row>
        <div className="rounded-lg border border-border p-4">
          <QueueList queue={queued(3)} disabled onRemove={noop} onMove={noop} aria-label="Blocked reorder" />
        </div>
      </Section>

      <Section title="Guild card and login">
        <div className="grid gap-3 sm:grid-cols-2">
          <GuildCard guild={{ id: '1', name: 'Lab 實驗室', nowPlaying: 'Lofi Hip Hop Mix' }} href="#" onOpen={noop} />
          <GuildCard guild={{ id: '2', name: 'A server with a name that is far too long to fit on one line' }} href="#" onOpen={noop} />
        </div>
        <div className="relative h-80 overflow-hidden rounded-lg border border-border">
          <div className="absolute inset-0 scale-75 origin-top">
            <LoginScreen notice="denied" />
          </div>
        </div>
      </Section>

      <Section title="Full-screen wash (cover colors)">
        <div className="grid grid-cols-4 gap-2">
          {HUES.map((h) => (
            <div key={h} className="relative h-24 overflow-hidden rounded-md border border-border">
              <CoverWash tint={{ h, c: 0.2 }} scheme={theme} />
              <span className="relative p-2 text-sm text-text">hue {h}</span>
              <span className="relative block px-2 text-xs text-text-muted">muted text</span>
            </div>
          ))}
          <div className="relative h-24 overflow-hidden rounded-md border border-border">
            <CoverWash tint={null} scheme={theme} />
            <span className="relative p-2 text-sm text-text">neutral</span>
          </div>
        </div>
      </Section>

      <Section title="Full-screen backgrounds (M17)">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {FX_STYLE_IDS.map((id) => (
            <div key={id} data-scheme={id === 'neon' ? 'dark' : undefined} className="relative aspect-16/10 overflow-hidden rounded-md border border-border bg-bg">
              {id === 'classic' ? <CoverWash tint={{ h: 175, c: 0.12 }} scheme={theme} /> : <FxCanvas style={id as CanvasFxStyle} colors={DEMO_COLORS} scheme={theme} intensity={0.8} speed={1} reduced={reducedMotion} pauseOffscreen mini />}
              <span className="relative block p-2 text-sm text-text">{id}</span>
              <span className="relative block px-2 text-xs text-text-muted">muted text{id === 'neon' ? ' (dark only)' : ''}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Skeleton and Cover">
        <Row label="skeleton">
          <Skeleton className="size-12" />
          <Skeleton className="h-4 w-40" />
        </Row>
        <Row label="cover">
          <Cover src={COVER} />
          <Cover />
          <Cover src="/api/cover/does-not-exist.png" />
          <span className="text-xs text-text-subtle">loaded, fallback, failed to load</span>
        </Row>
      </Section>

      <Section title="PlaylistCover">
        <Row label="4 covers (2x2)">
          <PlaylistCover covers={[COVER, COVER, COVER, COVER]} className="size-24" />
          <PlaylistCover covers={[COVER, COVER, COVER, COVER, COVER]} className="size-40" />
          <FavoritesCover className="size-24" />
          <FavoritesCover className="size-40 text-5xl" />
          <span className="text-xs text-text-subtle">collage, detail size, favorites cover</span>
        </Row>
        <Row label="1 to 3 covers">
          <PlaylistCover covers={[COVER]} className="size-24" />
          <PlaylistCover covers={[COVER, COVER, COVER]} className="size-24" />
          <span className="text-xs text-text-subtle">the first one fills it</span>
        </Row>
        <Row label="no covers, failed">
          <PlaylistCover covers={[]} className="size-24" />
          <PlaylistCover covers={['/api/cover/does-not-exist.png']} className="size-24" />
          <PlaylistCover covers={['/api/cover/a.png', '/api/cover/b.png', '/api/cover/c.png', '/api/cover/d.png']} className="size-24" />
          <span className="text-xs text-text-subtle">empty, one that failed to load, four that failed</span>
        </Row>
      </Section>

      <Section title="Radio (M24)">
        <Row label="Radio cards">
          <div className="w-40">
            <RadioCard station={GALLERY_STATIONS[0]!} playing={false} onPress={noop} />
          </div>
          <div className="w-40">
            <RadioCard station={GALLERY_STATIONS[1]!} playing onPress={noop} />
          </div>
          <div className="w-40">
            <RadioCard station={GALLERY_STATIONS[2]!} playing={false} onPress={noop} />
          </div>
          <span className="text-xs text-text-subtle">off, playing, still preparing</span>
        </Row>
        <Row label="Radio control">
          <RadioMenu stations={GALLERY_STATIONS} stationId={null} disabled={false} onSelect={noop} />
          <RadioMenu stations={GALLERY_STATIONS} stationId="jazz" disabled={false} onSelect={noop} />
          <RadioMenu stations={GALLERY_STATIONS} stationId="lofi" disabled={false} djLocked onSelect={noop} />
          <span className="text-xs text-text-subtle">off, on air, DJ-locked</span>
        </Row>
      </Section>

      <Section title="CardRow, PlaylistCard and SongCard">
        <Row label="Playlist cards">
          <div className="w-40">
            <PlaylistCard playlist={{ id: '1', name: 'Lofi 收藏', description: '', trackCount: 6, durationMs: 3_900_000, covers: [COVER, COVER, COVER, COVER], createdAt: '', updatedAt: '', sharedGuildIds: [] }} queueDisabled={false} onOpen={noop} onAdd={noop} onShuffle={noop} onShare={noop} onRename={noop} onDuplicate={noop} onDelete={noop} />
          </div>
          <div className="w-40">
            <PlaylistCard playlist={{ id: '2', name: '公開中的歌單', description: '', trackCount: 3, durationMs: 600_000, covers: [COVER], createdAt: '', updatedAt: '', sharedGuildIds: ['1', '2'] }} queueDisabled={false} onOpen={noop} onAdd={noop} onShuffle={noop} onShare={noop} />
          </div>
          <div className="w-40">
            <PlaylistCard playlist={{ id: '3', name: '深夜 Chill', description: '', trackCount: 5, durationMs: 1_200_000, covers: [], createdAt: '', updatedAt: '' }} owner={{ id: 'u9', name: 'Aiko 愛子' }} queueDisabled={false} onOpen={noop} onAdd={noop} onShuffle={noop} onCopy={noop} />
          </div>
          <div className="w-40">
            <PlaylistCard playlist={{ id: '4', name: '空的歌單', description: '', trackCount: 0, durationMs: 0, covers: [], createdAt: '', updatedAt: '', sharedGuildIds: [] }} queueDisabled onOpen={noop} onAdd={noop} onShuffle={noop} />
          </div>
          <span className="text-xs text-text-subtle">owner's, shared (globe), somebody else's (owner line), queueing off</span>
        </Row>
        <Row label="Song cards">
          <div className="w-40">
            <SongCard
              title="Horimiya OP Full / a title that is far too long to fit on one line"
              cover={COVER}
              subtitle={<Requester member={{ id: 'u1', name: 'Mei' }} />}
              detail="3 分鐘前"
              extra={<HeartButton liked title="Horimiya OP Full" onPress={noop} className="bg-overlay/80 backdrop-blur-sm" />}
              onPress={noop}
            />
          </div>
          <div className="w-40">
            <SongCard title="Lofi Hip Hop Mix" subtitle={<Requester member={{ id: 'autoplay', name: 'Autoplay' }} />} detail="昨天" onPress={noop} isPending />
          </div>
          <div className="w-40">
            <SongCard title="Cannot add right now" cover={COVER} subtitle={<Requester member={{ id: 'u2', name: 'Aiko' }} />} />
          </div>
          <span className="text-xs text-text-subtle">default, pending, inert (no control of the player)</span>
        </Row>
        <CardRow title="最近播過" action={{ label: '查看全部', onPress: noop }}>
          {Array.from({ length: 12 }, (_, i) => (
            <SongCard key={i} title={`Song ${i + 1}`} cover={i % 3 === 0 ? undefined : COVER} subtitle={<Requester member={{ id: 'u1', name: 'Mei' }} />} detail="3 分鐘前" onPress={noop} />
          ))}
        </CardRow>
        <CardRow title="Playlists">
          {Array.from({ length: 3 }, (_, i) => (
            <PlaylistCard key={i} playlist={{ id: `${i}`, name: `Playlist ${i + 1}`, description: '', trackCount: 3, durationMs: 600_000, covers: [COVER], createdAt: '', updatedAt: '', sharedGuildIds: [] }} queueDisabled={false} onOpen={noop} onAdd={noop} onShuffle={noop} />
          ))}
        </CardRow>
      </Section>

      <Section title="Search (command palette)">
        <SearchFrame label="Empty input, with recent searches" text="" state={{ status: 'idle' }} recents={['lofi hip hop', 'jazz', '祈りの唄']} />
        <SearchFrame label="Empty input, nothing recent" text="" state={{ status: 'idle' }} />
        <SearchFrame label="Loading" state={{ status: 'loading', query: 'lofi' }} />
        <SearchFrame
          label="Results: row 1 selected, row 2 queued, row 3 just added; two selected shows the action bar"
          queued={new Set([trackKey('https://example.test/s2')])}
          added={new Set(['s3'])}
          selected={new Set(['s1', 's4'])}
        />
        <SearchFrame label="No results" text="zzzz" state={{ status: 'ready', query: 'zzzz', results: [] }} />
        <SearchFrame label="Rate limited (counts down)" state={{ status: 'rate-limited', query: 'lofi', until: 0 }} secondsLeft={42} />
        <SearchFrame label="Error with retry" state={{ status: 'error', query: 'lofi', message: '搜尋服務暫時無法使用，請稍後再試。' }} />
        <SearchFrame label="Link: YouTube video" text="https://www.youtube.com/watch?v=testvideo01" state={{ status: 'idle' }} />
        <SearchFrame label="Link: YouTube video, already queued" text="https://www.youtube.com/watch?v=testvideo01" state={{ status: 'idle' }} queued={new Set([trackKey('https://youtu.be/testvideo01')])} />
        <SearchFrame label="Link: playlist" text="https://www.youtube.com/playlist?list=PL1234567890" state={{ status: 'idle' }} />
        <SearchFrame label="Link: any other URL, adding" text="https://example.com/song.mp3" state={{ status: 'idle' }} urlPending />
        <SearchFrame label="Link: just added" text="https://youtu.be/testvideo01" state={{ status: 'idle' }} urlAdded />
        <SearchFrame label="Blocked (no control): searching works, adding does not" blockedReason="加入語音頻道才能控制播放" />
        <SearchFrame label="Blocked after selecting" blockedReason="Bot 在另一個語音頻道,加入該頻道才能控制" selected={new Set(['s1'])} />
        <SearchFrame label="Adding in progress" pending={new Set(['s1'])} busy selected={new Set(['s1', 's2'])} />
      </Section>

      <Section title="TrackRow">
        <TrackList aria-label="Tracks">
          <TrackRow
            id="1"
            title="Never Gonna Give You Up (Official Music Video) - a title that is far too long to fit on one line"
            subtitle="Rick Astley · 請求者 Rin"
            cover={COVER}
            durationMs={213_000}
            trailing={
              <Button iconOnly size="sm" variant="ghost" aria-label="Remove">
                <TrashIcon aria-hidden />
              </Button>
            }
          />
          <TrackRow id="5" title="Disabled" subtitle="Channel" durationMs={185_000} isDisabled />
          <TrackRow id="6" title="Cover failed to load" subtitle="Channel" cover="/api/cover/missing.png" />
        </TrackList>
        {/* Each forced row gets its own list: Forced needs real DOM around it, which GridList children are not. */}
        {(['hovered', 'focus-visible', 'pressed'] as const).map((state) => (
          <Forced key={state} state={state}>
            <TrackList aria-label={`Track (${state})`}>
              <TrackRow id={state} title={`${state} (forced)`} subtitle="Channel" durationMs={185_000} />
            </TrackList>
          </Forced>
        ))}
        <div className="flex h-14 items-center gap-3 px-2" aria-hidden>
          <Skeleton className="size-10" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      </Section>
    </div>
  )
}

export default function Gallery() {
  return (
    <div className="min-h-dvh bg-bg p-6 text-text">
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel theme="light" />
        <Panel theme="dark" />
      </div>
      <ToastRegion />
    </div>
  )
}
