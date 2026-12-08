# dcdj web — design system and UI spec

> This document is the single reference for `web/` interface design (visual tokens, layout, components, interaction, shortcuts, accessibility, and frontend architecture).
> For the backend API, SQLite, and cross-service business rules, see [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) and [`docs/features/`](../docs/features/).

## 1. Design principles

1. **Tool first, media as accent.** The skeleton is like Linear or Raycast: neutral colors, high information density, strict alignment. Media atmosphere (large covers, cover-based colors, and flowing backgrounds) appears only in the full-screen player.
2. **One set of tokens, no exceptions.** Every color, font size, spacing, radius, shadow, and duration comes from the tokens in §3. Components must not contain arbitrary values (`#xxxxxx`, `13.5px`, Tailwind arbitrary values in `[...]` form); the Oxlint `outtrue` rules enforce this.
3. **Keyboard first.** Every major action has a shortcut, focus is always visible, and the Tab order follows the visual order.
4. **Restrained motion.** There is only one signature animation (the cover morph between the player bar and full screen); everything else is functional motion of ≤240ms that fully respects `prefers-reduced-motion`.
5. **Read-only still has value.** Without control, or as a non-DJ, the screen still renders normally; only restricted controls are disabled with an explanation (`DisabledReason` / banner), never blocking the whole screen.
6. **No empty shells.** Unimplemented features are always hidden; no "coming soon".

## 2. Tech stack

| Item | Choice |
|---|---|
| Framework | React 19, Vite 8, TypeScript, Tailwind 4 |
| Component library | **React Aria Components** (`react-aria-components`), unstyled, wrapped in `src/ui/` with the §3 tokens applied |
| Motion | Motion (`motion/react`) |
| Icons | Phosphor (`@phosphor-icons/react`); `fill` for playback controls, `regular` elsewhere |
| Fonts | Geist (Latin and digits, self-hosted, with `tnum` on); system fonts for Chinese |
| Component showcase | The dev-mode `/dev/gallery` page (not in production builds) |

```css
--font-sans: 'Geist', 'PingFang TC', 'Microsoft JhengHei', 'Noto Sans TC', system-ui, sans-serif;
--font-mono: 'Geist Mono', ui-monospace, monospace;
```

Strict CSP (`script-src 'self'`, `style-src 'self'`): fonts are self-hosted or imported from npm, and covers always go through `/api/cover` (`src/lib/cover.ts`).

## 3. Design tokens (`src/styles/tokens.css`)

There are only two themes: dark (default) and light. The preference is `system` / `light` / `dark`; an explicit choice is expressed as `<html data-theme="light|dark">` (`system` sets no attribute).
- **No flash of white**: `public/theme-init.js` is an external blocking `<script src>` (CSP-compliant) that reads `localStorage` (`dcdj:theme`) and sets `data-theme` before first paint; after sign-in it's corrected from the server preference (`lib/prefsSync.ts`).
- **Cascade and contrast checks**: `tokens.test.ts` and `themeInit.test.ts` enforce all six theme combinations and WCAG AA contrast (`≥ 4.5:1`).

### 3.1 Color

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#0e0e11` | `#ffffff` | Page background |
| `--surface-1` | `#16161a` | `#f7f7f8` | Sidebar, player bar |
| `--surface-2` | `#1e1e23` | `#efeff1` | Hovered rows, inputs |
| `--surface-3` | `#26262c` | `#e6e6e9` | Pressed, selected rows |
| `--overlay` | `#1a1a1f` | `#ffffff` | Command palette, menus, tooltips (with shadow) |
| `--border` | `rgb(255 255 255 / 0.08)` | `rgb(0 0 0 / 0.08)` | Dividers, outlines |
| `--border-strong` | `rgb(255 255 255 / 0.14)` | `rgb(0 0 0 / 0.14)` | Inputs, overlay outlines |
| `--text` | `#ededf0` | `#18181b` | Primary text |
| `--text-muted` | `#a1a1aa` | `#52525b` | Secondary text (channel, requester) |
| `--text-subtle` | `#8a8a93` | `#6b6b74` | Tertiary text (timestamps, hints) |
| `--accent` | `#6d4aff` | `#5b3df5` | Primary button background, progress bar, selection indicator |
| `--accent-hover` | `#7d5dff` | `#4e30e6` | Primary button hover |
| `--accent-text` | `#a593ff` | `#5b3df5` | Accent text, links, focus ring |
| `--accent-soft` | `rgb(109 74 255 / 0.16)` | `rgb(91 61 245 / 0.10)` | Selected / added background |
| `--on-accent` | `#ffffff` | `#ffffff` | Text on the accent background |
| `--success` | `#3ccf91` | `#14804a` | "Added ✓" |
| `--warning` | `#f5b544` | `#a15c00` | Permission hints |
| `--danger` | `#ff6369` | `#cd2b31` | Errors, removal |

Enforced contrast: `--text`, `--text-muted`, `--text-subtle`, and `--accent-text` are all `≥ 4.5:1` on `--bg` / `--surface-1` / `--surface-2`; `--on-accent` is `≥ 4.5:1` on `--accent`.

### 3.2 Type, spacing, radius, layers, and motion

- **Type scale** (weights 400 / 500 / 600 only; all numbers use `tabular-nums`):
  `--text-xs` 12/16, `--text-sm` 13/18, `--text-md` 14/20 (base), `--text-lg` 16/24, `--text-xl` 20/28, `--text-2xl` 28/36, `--text-3xl` 36/40 (only for large numbers such as the quiz countdown).
- **Spacing and hit targets**: 4px grid (`4 8 12 16 20 24 32 40 48 64`); minimum desktop hit target 32×32, main play button 40×40.
- **Radius**: `--radius-xs` 4, `--radius-sm` 6, `--radius-md` 8, `--radius-lg` 12, `--radius-full`.
- **Shadows and z-layers**: shadows (`--shadow-overlay`) are for overlays only; flat elements are layered with `--border` or background color. z-layers: content 0, sidebar and player bar 10, full screen 20, command palette / dialogs 30, menus / tooltips 40, toasts 50.
- **Motion**: `--dur-fast` 120ms, `--dur-base` 180ms, `--dur-slow` 240ms, `--ease-out` `cubic-bezier(0.2, 0, 0, 1)`; the cover transition is a Motion spring (stiffness 380, damping 36). With `prefers-reduced-motion: reduce`, it becomes a plain fade or 0ms.

## 4. Layout

### 4.1 Main view (`AppShell`)

```
┌────────────┬───────────────────────────────────────────────┐
│ Server ▾   │  Page title                      [ / Search ]  │
│────────────│                                                │
│ ● Home     │                                                │
│ ○ Queue    │      Content (home / queue / search /          │
│ ○ Search   │      history / charts / playlists / liked)     │
│ ○ History  │                                                │
│ ○ Charts   │                                                │
│ ○ Playlists│                                                │
│ ○ Liked    │                                                │
│────────────│                                                │
│ Avatar Name│                                                │
├────────────┴───────────────────────────────────────────────┤
│ ▲ Permission / connection notice (only when needed, 28px)   │
├────────────────────────────────────────────────────────────┤
│ [Cover] Title / requester  ⇄ ⏮ ▶ ⏭ ↻  0:42 ━━━━── 3:51  🔊 👥 ⤢ │
└────────────────────────────────────────────────────────────┘
```

- **Sidebar**: 232px wide (`--surface-1`); collapses to a 64px icon rail below `1024px` and becomes a top menu below `768px`. The server switcher is at the top, navigation in the middle, and the user menu (appearance, language, settings, sign out) plus a light/dark quick toggle at the bottom.
- **Player bar (`PlayerBar`)**: 72px tall. Left (30%: 48px cover, single-line truncated title, heart button, requester), center (controls and progress bar), right (autoplay toggle, listener avatar stack, and expand to full screen). The player has no volume control: volume is shared by the whole voice channel and is adjusted only as the server volume under "Settings › Server" (requires "Manage Server"); personal volume is Discord's per-user volume, as noted at the bottom of the shortcuts panel. When a track is playing, any non-control area of the bar expands full screen on click (not when dragging more than 4px or selecting text).
- **Radio controls (`RadioMenu`)**: to the left of the autoplay button in the right side of the player bar. When radio is off, it's a radio icon button that opens the station menu; when on, it becomes a "station icon + name" pill (12px from the controls on its right), the menu can switch stations or "Turn off radio", and the autoplay button is hidden (autoplay has no effect while radio is on). Full screen shows the same pill 8px below the track info. Permissions match autoplay (disabled without control, DJ-only in DJ mode). See [`radio.md`](../docs/features/radio.md).
- **Standalone pages**: the sign-in page, server picker, and settings pages (`/settings/{personal|server|system}`) don't show the sidebar or player bar.

### 4.2 Full-screen player (`FullScreenPlayer`)

- Covers the whole window, with a frosted "⌄ Collapse `Esc`" button at top left, the room pill at top center (see [`room-presence.md`](../docs/features/room-presence.md)), and a subtle activity strip for others at bottom left.
- The left column is vertically centered: cover (up to 480px, `size="large"`, showing the small image first and fading in the large one to avoid a white flash during the transition), a wider single-line title area (`max-w-180`) with the heart button, progress bar, and the control row (autoplay button absolutely positioned at the left end, keeping the main play button centered).
- The right column is 400px wide (collapsed by default, remembered in `localStorage`) with "Lyrics | Queue | Listeners" tabs ("Queue | Listeners" only when lyrics are disabled); when collapsed, an "Up next: N" pill button sits on the right edge.

### 4.3 Full-screen background effects (`CoverFx` / `lib/fx/`)

- **Six styles**: `classic` (static `CoverWash`, default), `soft`, `aurora`, `neon` (forces dark tokens), `film` (film grain), `liquid` (liquid mesh).
- **Palette**: the cover is drawn through `/api/cover` into a 40×40 canvas; k-means (k=5) picks five colors with relative luminance limits (dark ≤ 0.11, light ≥ 0.30); black-and-white covers get the brand purple added.
- **Performance and contrast**: the canvas is capped at 30 fps (stopped when the tab is hidden or the view is closed; a static frame with reduced motion); every second it samples the pixels behind the title and adjusts the `--scrim` overlay to keep `≥ 4.5:1` contrast (verified by `tokens.test.ts` and `nextScrim` unit tests).
- **Station colors**: while a radio track plays, the station's 2–3 configured colors replace the cover palette; colors are applied through the CSSOM (`style.setProperty`), never an inline style attribute.
- Switched live under "Settings › Personal" with six 16:10 live preview cards (drawing controlled by `IntersectionObserver`) plus intensity (0–100) and speed (0–300) sliders.

## 5. Components and shared interactions

All base components live in `src/ui/` and are shown in every state on `/dev/gallery`:
`RadioCard`, `RadioMenu`, `StationIcon`, `QuizChoice`, `Button`, `IconButton`, `HeartButton`, `Tooltip`, `Kbd`, `Slider`, `TrackRow`, `Cover`, `PlaylistCover`, `FavoritesCover`, `Menu`, `TextField`, `Switch`, `Select`, `NumberField`, `SegmentedControl`, `Tabs`, `ConfirmDialog`, `DisabledReason`, `Banner`, `Toast`, `EmptyState`, `ErrorState`, `Skeleton`, `CardRow`, `GuildIcon`, `MemberAvatar`, `Requester`.

### Shared interaction rules

- **Long titles**: always single-line `truncate`, with the full text in `title`.
- **Player info line**: channel and requester are separated by spacing (12px), not a "·" separator.
- **Optimistic update boundary**: only the autoplay toggle, starting / switching / stopping radio, hearts, personal preferences, home ordering, and queue / playlist drag reordering are optimistic (all roll back with a toast on failure); every other action waits for the server response or SSE push.
- **Toasts with actions**: only for immediately reversible actions (clear queue "Undo", playlist / liked song removal "Undo", copy playlist "Open"), managed by a React Aria Toast region (hover / focus pauses the timer).
- **Drag reordering (queue and personal playlists)**: React Aria `useDragAndDrop`, with a `DotsSixVertical` handle on hover or focus, and keyboard `Ctrl+↑ / Ctrl+↓`.
- **Cover preloading and sizes**: small (default) for lists and the player bar; `size=large` for full screen and search previews, preloaded in the background by `usePreloadCover` when a track becomes the current one.
- **Autoplay requester**: when `id === 'autoplay'`, a `SparkleIcon` circle replaces the avatar and "Autoplay pick" is shown in the viewer's language.
- **Radio requester**: when `id` is `radio:<station>`, a `RadioIcon` circle (accent background) replaces the avatar and the station name is shown. The station name always comes from the frontend's station list in the viewer's language (the server state is shared, and its station names follow the Discord server's language). While radio is on, the player bar and full screen show the channel / artist on the requester line of radio tracks (the pill already names the station, so it isn't repeated; with no channel, full screen omits the line); a radio track still playing after radio is turned off is labeled with the radio icon + station name.
- **Station cards (`RadioCard`, the home "Radio" row, first by default)**: built on `CardRow`; the card face is a station-color gradient + `StationIcon` (no external images), and a single status line under the name appears only when there's a status (playing / preparing; otherwise left blank for alignment). The playing station shows an equalizer and sets `aria-pressed`, with the visible text as its accessible name. Click to start, click the playing station again to stop; without control or as a non-DJ the card is `aria-disabled`, and a station still preparing can't be started.
- **Heart button placement**: player bar, full screen, the now-playing card in the queue, every list row (left of the `trailing` ⋯), and the top-right corner of home song cards. Search rows can't nest interactive elements inside a `listbox`, so they use a mouse-shortcut `span` and the ⋯ menu provides the keyboard / screen reader option.

### Music quiz (`features/quiz/`)

See [`quiz.md`](../docs/features/quiz.md) for the spec.

- **Entry points**: route `/g/:id/quiz` (shortcut `G Z`) and the "Quiz" sidebar item (with an accent dot on the icon while a game is running). While a game is running and you're not on the quiz page, a top `Banner` (info) shows "Quiz in progress" and "Join".
- **Full-window theater (`QuizTheater`)**: the quiz page is a `FullScreenOverlay` (React Aria `ModalOverlay`, always dark with `data-scheme="dark"`) covering the whole console; the **entire flow** (setup → lobby → countdown / answering → reveal → results) shows no sidebar or player bar. The background is `CoverFx`: a fixed brand-purple palette for setup / lobby / answering, the track's cover palette for the reveal, and a purple + warm gold (`--warning`) spotlight palette for results. `Esc` and the top-left button leave the theater for the server home page (with the scoreboard drawer open, `Esc` closes the drawer first). The theater sits over the page the user was on (`AnimatePresence` in `GuildPage`), entering with a 200ms fade-in while scaling down from 1.02 and leaving with a 140ms fade-out (fades only with reduced motion).
- **Floating top bar** (64px tall, transparent, `grid-cols-bar-center`): the left side has only a `Button variant="floating"` matching the full-screen player's "Collapse": `← Back Esc` (setup / lobby / results) or `⌄ Collapse Esc` (during play); the center shows `Question n / N` + round dots only during play; the right side has only a matching `floating` "‹ Scoreboard" button (toggling the scoreboard drawer) during play, or the host's "End game" in the lobby.
- **Sound control**: a single frosted pill fixed at the bottom right of the stage, with only the UI sound toggle (bell icon); music volume isn't adjusted in the theater (personal volume is Discord's per-user volume).
- **Spectators joining**: during play, people who haven't joined see why they can't answer, plus a hero "Join game" button, below the timer.
- **Scoreboard drawer (`QuizScoreboard`)**: collapsed by default; a 360px frosted panel slides in from the right (over the stage, not pushing the layout), with the host's "End game" at the bottom. It lists the full ranking, host crown, streak flame, answered check marks, reveal `+N`, and rolling total scores; respects `prefers-reduced-motion` (fades instead).
- **Setup (`QuizSetup`)**: a stage up to 1040px wide titled "Quiz party", with 16px between the title and the cards. The left column (3/5) is a frosted card choosing the question pool with a 2×2 of single-line `RadioCardOption variant="glass"` (8px radius, purple glow when selected, icon + name only): server top tracks / featured radio / playlists and liked songs / external link. Below it, a contextual area switches by source: (nothing for server top tracks) a grid of small station cards / a playlist `Select` / an external link (40px `TextField size="lg"` with a link icon, and below it a `role="status"` live detection line: playlist ✓, single track ⚠ can't open a room, invalid link ✕). The right column (2/5) holds four `SegmentedControl` groups — questions, answer time, question type, and clip — then a single-line live summary (items separated by thin vertical rules, `Separated`) and a full-width `Button variant="hero" size="xl"` "Open room".
- **Lobby (`QuizLobby`)**: up to 880px wide. In the center is an SVG preparation progress ring with a 128px vinyl outer ring (`role="progressbar"`, arc length set via SVG attributes); once the game can start it turns `--success` and glows with a slow breathing pulse, with the text "Ready, start any time / Preparing questions…" below. Below that, 280px frosted seat cards are centered and wrapped (joined players only; 40px avatar, yourself highlighted in light purple, host crown, a green online dot for others; fading and scaling in with a Motion spring and recentering smoothly with `layout`). At the bottom is a centered hero button, "Start quiz" (host; enabled once the first 3 questions are ready) or "Join game", with an extra hint line only when the game can't start yet or is waiting for the host.
- **Answering (`QuizRound` + `ui/QuizChoice`)**: a fixed-height central visual (countdown, answering, and reveal share the same position, so the layout never jumps): during the countdown, a pulsing large number in a frosted disc; while answering, a 240px slowly spinning mystery vinyl (`bg-vinyl` grooves, purple label with an embedded `Equalizer`) circled by a countdown ring shrinking every frame via SVG `stroke-dashoffset` (turning `--warning` at 5 seconds left and `--danger` with a pulse at 3), and a centered 36px (`text-3xl`) monospaced timer below (no answer count; spectators also see why they can't answer and a join button). Below is a 2×2 grid of `QuizChoice` frosted keycap cards up to 820px wide (84px tall; keycaps `1`–`4`, title up to two lines, artist), answered with keyboard `1`–`4`; the locked choice gets a bright purple outline + purple glow + a top-right "Locked" badge, and the rest dim.
- **Reveal**: the central visual turns into a horizontal album layout in place: a 220px cover sharpens from `blur(16px)` with a Motion spring (a fade-in with reduced motion), and on the right a result badge (correct `+N` / wrong / no answer), a warm-gold "n streak" pill for streaks ≥ 2, the 28px title with a heart button on the same line, and the artist; a thin line along the bottom drains over 5 seconds to signal the next question. Choice cards: the answer gets a `--success` outline + green glow + "Answer" badge; your wrong pick gets a `--danger` outline + cross; wrong choices others picked dim; wrong choices nobody picked drop to 45% opacity; avatars of players who picked a choice stack at its bottom-right corner.
- **Results (`QuizResults`)**: on top, the award ceremony (natural height, not filling the viewport): a warm-gold trophy + "Results", a 2-1-3 stepped podium (240 / 190 / 165px tall, rising in `#3 → #2 → #1` order; the winner's step has a purple base + warm-gold top glow `shadow-glow-gold` + a floating crown); with a single player, a centered personal stats card instead. Players from 4th place on are listed as single-line frosted pills (rank, name, score, no dot separators); the page scrolls without a visible scrollbar (`scrollbar-none`); up to 3 highlight pills (fastest correct answer / longest streak / perfect game; name and value separated by a thin rule). Everyone gets a hero "Play again" button that only takes themselves back to setup (others' results are unaffected and switch to the new lobby only when someone starts a new game). Below, 48px apart, is a "This game's songs (N)" card up to 920px wide ("Save as playlist", question numbers from `01`, 44px covers, a red "Boss song" pill on the lowest answer rate, artist, answer rate, and the fastest player with their time, separated by thin rules (`Separated`, no dots), and a heart button).
- **Theater-only styles**: `Button variant="hero"` (Open room, Start quiz, Join game, Play again) is a glowing purple button with an 8px radius (`rounded-md`); frosted cards / pills (`GLASS_CARD`, `GLASS_PILL` in `theater.ts`: `bg-surface-1/70` + `backdrop-blur-lg`), glow utilities (`shadow-glow-accent` / `-success` / `-danger` / `-gold`, `glow-accent` for SVG), `bg-vinyl`, `animate-breathe`, `animate-drain` (all in `base.css`, stopped with reduced motion); scores always use thousands separators and monospaced digits.
- **Playback lock**: during a game (countdown through reveal), the whole player bar is disabled and hides the heart, progress, and duration (so the track and clip position aren't hinted), with the subtitle "Quiz in progress, the player is controlled by the game"; full screen is closed and can't be opened; all global playback shortcuts are disabled; entry points for adding tracks are disabled for the same reason, and actions on the queue page are disabled.
- **Charts**: the charts page's type switcher includes "Quiz" (`QuizLeaderboard`, no time range), with columns for rank, player, games, wins, accuracy, average time to a correct answer, longest streak, and total points (secondary columns hidden on narrow screens).

## 6. Permissions, connection, and error states

- **Voice block (`block`)**: with `join-voice` / `other-channel`, a 28px warning banner above the player bar disables playback controls and explains why; liked songs, playlist management, browsing, and search are unaffected.
- **DJ disabled state (`DisabledReason`)**: disabled buttons can't trigger hover or focus, so they're wrapped in a focusable `DisabledReason` (`role="group"`) that shows the reason in a tooltip; restricted shortcuts are skipped without sending a request.
- **Connection state**: when disconnected, a thin "Reconnecting…" bar appears, turning into "Can't connect" with a retry after 15 seconds; on `revoked`, it returns to the server picker. The server sends a `ping` every 5 seconds; if the stream is silent for 12 seconds (7 seconds when the page returns to the foreground), or the quiz countdown ended 3 seconds ago without a reveal, the client reopens the stream and resyncs.

## 7. Search and command palette (`features/search/`)

- Entry: global `/` or `Ctrl+K` opens the command palette (640px wide, up to 70vh), sharing one component with the sidebar "Search" page (built on `ListBox` so virtual focus can stay in the input).
- Searches automatically 400ms after typing stops (nothing sent under 2 characters, identical queries cached for 5 minutes, stale requests cancelled with `AbortController`, 429 shows a countdown without a toast).
- **URL detection (`urlDetect`)**: YouTube video / playlist, SoundCloud, and Spotify links (with a disabled hint when `features.spotify` is false) show a URL card instead.
- **Add-to-playlist mode**: opening the command palette from a personal playlist's detail page enters "Add to <playlist>" mode, which hides play next / play now and ignores voice control permissions.

## 8. Keyboard shortcuts (`src/lib/shortcuts.ts`)

All shortcuts live in a single table, shared by the help panel (`?`) and tooltips; they're ignored inside inputs or when non-matching modifiers are held.

| Shortcut | Action |
|---|---|
| `Space` | Play / pause |
| `Shift+→` / `Shift+←` | Next / previous track |
| `←` / `→` | Rewind / fast-forward 5 seconds |
| `S` / `L` / `A` | Shuffle / loop mode / autoplay toggle |
| `F` | Expand or collapse full screen |
| `Q` / `Shift+L` / `U` | Full-screen right panel: queue / lyrics / listeners |
| `Ctrl+↑` / `Ctrl+↓` | Queue and personal playlists: move track up / down |
| `Alt+Enter` / `Alt+Shift+Enter` | Search, history, charts, playlists: play next / play now |
| `/`, `Ctrl+K` | Open the search command palette |
| `G` then `O` / `Q` / `S` / `H` / `C` / `Z` / `P` / `F` | Go to home / queue / search / history / charts / quiz / playlists / liked songs |
| `1`–`4` | Answer in the quiz (quiz page only) |
| `?` / `Esc` | Shortcuts help panel / close the topmost overlay |

## 9. i18n and tone (`src/i18n/`)

- Supports `zh-TW` (the `Messages` type is inferred from its dictionary) and `en` (kept in sync by the type; a missing key fails compilation).
- Always read through the `msg` proxy at render time; **never** store translated strings in module constants or `useState` / `useMemo` / `useRef` (so switching languages updates in place without remounting).
- Chinese is short and direct, with no exclamation marks, and errors must state the next step; English uses sentence case, no exclamation marks, and handles plurals correctly.

## 10. Accessibility

- Every interactive element is built on React Aria; never bind clicks on a `div` (clicking the whole player bar is only a mouse shortcut; the keyboard path still goes through the inner buttons).
- Focus ring: `2px` `--accent-text` with a `2px` offset, shown only for keyboard focus (`data-focus-visible`).
- The progress bar provides `aria-valuetext`; dynamic feedback uses live regions; every component test runs `vitest-axe`, and E2E runs a full axe scan in both light and dark.

## 11. Frontend directory structure and dependency boundaries

```
src/
  app/            App shell, routing, sidebar, global shortcuts, help panel
  features/
    auth/         Sign-in screen, user menu
    charts/       Server charts
    favorites/    Liked songs
    guilds/       Server picker and switcher
    history/      Play history
    home/         Home page and section ordering
    player/       Player bar, full screen, background effects, lyrics, listeners
    playlists/    Personal and shared playlists
    queue/        Queue page and restore card
    quiz/         Music quiz theater
    search/       Command palette and search page
    settings/     Personal / server / instance settings pages
  ui/             React Aria base components (with matching *.test.tsx)
  hooks/ lib/ api/ styles/ i18n/ dev/
```

**One-way dependency invariant (enforced by the Oxlint `one-way-imports` rule)**: `features/*` must not import each other's internal files; shared logic always goes through `ui/`, `hooks/`, or `lib/`.
