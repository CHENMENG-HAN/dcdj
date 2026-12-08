# Music quiz

> Implementation: `music-server/src/{player,source,service}.rs`, `bot/src/quiz/`, `web/src/features/quiz/`.
> **Smoothness** comes first, "fun" second. Any feature that would break the performance budget below is not built.

## Performance budget (acceptance criteria)

In a Docker deployment, running 10 games each from radio, charts, and external URL sources, every P50 must be met:

| Metric | Budget | Measured by |
|---|---|---|
| End of reveal → next question audible | ≤ 300 ms | music-server `gap_ms` |
| Click answer → UI feedback | ≤ 100 ms | optimistic update, without waiting for HTTP / SSE |
| Lobby prepares 10 questions (radio / charts / playlists) | ≤ 15 s | bot `quiz prepare` timing |
| Lobby prepares 10 questions (external URL) | ≤ 30 s | same |
| Broken tracks noticed by players during a game | 0 | replaced by spare tracks, never shown on any screen |

- **The game can start once the first 3 questions are ready**; the rest are prepared during play, staying 4 questions ahead of the current one (`LOOKAHEAD_ROUNDS`) instead of preparing the whole game in the lobby. Every question needs YouTube requests (Spotify tracks are searched, then resolved), and firing them all at once would get the server IP flagged as a bot by YouTube.
- Once the game starts, the critical path **never waits on yt-dlp**: all resolving, validation, and clip start calculation happen in the lobby or during the previous question.

## Design principles

- Waiting on yt-dlp in the critical path is the main cause of stutter; seamless play needs background warming plus a paused handle opened ahead of time.
- music-server gets only **general-purpose** capabilities, never a second playback path for one feature; the game uses the regular queue.
- The quiz reads its question pool only through read-only interfaces, so it isn't coupled to any other feature's internals.

## Scope

- Answering happens only in the web console; **no new Discord commands** (Discord only gets the start and results messages).
- Audio plays through the Discord voice channel, so everyone hears the same source.
- Four choices only, **no free-text answers** (YouTube titles are too messy, and false negatives are frustrating).
- Not built: guess the year (no reliable release-year data), vote to skip a question, in-browser playback.

## Participation and flow

- **Who can answer**: people in the bot's voice channel; other server members can **spectate** (see rankings and reveals, but not answer).
- **Starting**: with an empty queue, anyone with control can start; with tracks in the queue, only DJs can (when DJ mode is off, this is the same as regular control). Starting snapshots the current queue to `saved_queue` and takes over playback; when the game ends, the original queue and position are **restored automatically**.
- **Host**: whoever started the game. Lobby settings:
  - Question pool (see next section)
  - Questions: `5 / 10 / 15 / 20` (default 10)
  - Answer time in seconds: `10 / 15 / 20 / 30` (default 15)
  - Question type: `guess the song / guess the artist`
  - Clip: `intro / chorus / mixed` (default mixed)
- **Joining**: people in the voice channel join with one click; **joining mid-game is allowed**, starting from 0 points.
- **Leaving voice**: the score is kept but you can't answer; you can continue when you come back.
- **Host handover**: when the host leaves the voice channel, the participant who has been in the channel longest becomes host; when no humans remain in the voice channel, the game ends and the queue is restored.
- The host can "end early". A bot restart ends the game (state lives only in memory), and `saved_queue` restores the original queue.

### Phases

`lobby` (background preparation) → `countdown` (5 s) → `guessing` → `reveal` (5 s) → next question's `guessing` … → `results`.

## Question pool

| Source | Notes |
|---|---|
| Server charts / history | `plays` and `history` ("our group's own songs") |
| Radio genre stations | Radio station pools (SQLite, read-only) |
| Playlists and liked songs | Your own playlists and liked songs, plus shared playlists / liked songs visible in this server |
| External URL | A YouTube or Spotify playlist |

- For external URLs, the playlist is expanded and only "questions + 3" random tracks get a full resolve, not the whole list; Spotify tracks are matched to YouTube only when picked. Up to 500 tracks are read from the playlist (`MAX_CANDIDATES`), **without** the playlist import limit (`maxPlaylistTracks`), so tracks deep in big playlists can be picked too.
- With fewer than "questions + 4" usable tracks, the game refuses to start and explains why.
- Each game prepares at most "questions + 3" tracks: the extras are **spare tracks** that silently stand in when preparation or playback fails.
- On a YouTube block (music-server reports `youtube is temporarily blocking this server`), the game ends right away and everyone is notified.

### Question types

- **Guess the song** / **guess the artist**, independent of the clip setting. Both have the same eligibility: the name must be high-confidence, and the artist can come from metadata or be cleanly parsed from an "Artist - Title" title (most MVs have no yt-dlp `artist`).
- Guess the artist: each artist is **the answer at most once** per game, unless no other artist is left among the candidates. Preparation also cycles through every artist once first.
- When the pool yields fewer than 3 questions, the lobby closes and the web explains why in a toast (guess the artist has its own hint, `notice` event `quizNotEnough`); with at least 3 but fewer than the chosen number, the game starts with the actual number.

### No repeats

- **Within a game**: each song appears once. "The same song" means the same URL, or the same normalized "title + artist" (MV and lyric versions, re-uploads, two Spotify tracks matched to the same YouTube video). Same title with a different artist (covers) counts as a different song.
- **Across games**: each server remembers the last 200 answers that were **actually played and revealed** (`quiz_played` table, keyed by URL and by title + artist; spares and failed questions don't count). New games first use songs **not yet played** (randomly), and only when the pool runs short do played songs come back, **least recently played first**.
- Within both groups, songs with clean titles are prepared first, and uncertain ones (waiting for yt-dlp metadata) come last.

## Title normalization

Each song's display name uses the first available of:

1. Spotify metadata (when the pool comes from Spotify)
2. yt-dlp `track` + `artist` (`TrackInfo.track_name` / `artist`, available only after a full resolve)
3. `parseTrackTitle(title, channel)` from `bot/src/lyrics/title.ts`

- All four choices are shown the same way, "**title**" as the heading + "artist" as the subtitle, so the format itself never gives the answer away (for example, only the answer having "Official MV").
- **Confidence**: a song that relies only on source 3 and either has no parsable artist or still has leftover brackets / tags after cleanup **is never an answer**; at most it's a distractor.
- Normalization happens during lobby preparation and adds no delay once the game starts.

## Distractors

- Drawn from the **same pool**, using high-confidence names only; distractors need only a name, not a resolve.
- **Same script** is preferred (Chinese, Japanese, Korean, and Latin kept apart) so nothing can be ruled out at a glance: a title with kana counts as Japanese and one with hangul as Korean; with only Han characters, the artist name decides (kana → Japanese, hangul → Korean, otherwise Chinese; an all-Han Japanese title with an artist name without kana is still treated as Chinese).
- Titles and artists are unique across the four choices; "guess the song" questions avoid other songs by the answer's artist.
- When the pool has fewer than 8 high-confidence songs, distractors are filled in from radio station pools in the same language.
- Distractors **already shown** earlier in the game go to the back and reappear only when no other names are left.
- **Choice covers**: shown only when **all four** choices have one, otherwise none are shown (the answer is actually played and matched to YouTube, so it's the most likely to have a cover; showing only its cover would give it away). Covers from the pool itself (album art) come first, falling back to the matched video's thumbnail. Spotify playlist tracks have no covers (the embed page doesn't provide them), so the answer and the chosen distractors are looked up on Spotify one by one (`GET /tracks/{id}`, cached).

## Clip start

- **Intro**: with lyrics, starts 4 s before the first sung line (skipping credit lines and "oh oh" fillers), so the end of the intro leads into the vocals; without lyrics, starts at 0. In both cases music-server skips leading silence (black MV openings and the like).
- **Chorus**: with cached synced lyrics (LRCLIB or YouTube manual captions), the time of the **most repeated lyric line** is used as the chorus start; without lyrics, a random point between 30% and 60% of the track, skipping silence.
- Lyrics are fetched in the lobby background (for both clip types); if none are found, it falls back as above without blocking preparation.
- **Mixed**: songs with lyrics get intro or chorus with equal chance; songs without lyrics always get a chorus clip (mid-track), because MV openings are often dialogue, sound effects, or long instrumental sections with no vocals.

## Timing and scoring

- **The server clock rules**: each question starts when bot receives that track's `TrackStarted`; SSE carries server timestamps, and the frontend estimates the clock offset to show the countdown. Answer time = time the server received the answer − start.
- **Correct**: base 1000 points. Answers within 1.5 s of the start get full points (absorbing Discord voice latency differences), then it drops linearly to 500 at the deadline.
- **Wrong**: 0 points, no penalty.
- **Streak**: +10% per consecutive correct answer, capped at +50%.
- The reveal comes early once everyone who can answer has answered.

## Reveal and results

- **Reveal (5 s)**: the song **keeps playing**; the cover sharpens from blurred and the cover-based palette background is applied; each choice shows the avatars of who picked it; a "♥ Like" button is offered.
- **Results**: a top-three podium; small awards (fastest correct answer, longest streak, perfect game); "save this game's songs as a playlist". The results screen stays for 3 minutes and everyone leaves on their own: the web's "Play again" only takes you back to setup without affecting others; a game showing only results **doesn't block a new game**, and whoever starts one replaces it (everyone else sees the new lobby right away).

## Spoiler and cheat protection

- During a game, the current title is hidden or masked everywhere: the player bar, full screen (title, cover, lyrics), the Discord Now Playing message (shows "Quiz in progress" instead), room activity, history, and the queue view.
- Game tracks are **not written to `history` or `plays`**.
- The answer **never appears in any API response or SSE before the reveal**; during answering only "who has answered" and the count are public, and who picked what is revealed only at the reveal (your own choice comes from `GET /quiz`'s `myAnswer`).
- Game tracks are identified by `requestedBy = "quiz"`: the web state shows only a masked title (no URL, cover, or channel), the lyrics API returns 404, "create playlist from queue" skips them, and room activity and likes don't record them.
- **Playback is locked during a game**: the web allows only the quiz API (other controls return `409 quiz_active`); Discord allows only `/web`, and Now Playing and undo buttons are rejected too. Autoplay, radio, and idle leave are paused during the game.

## Cross-service contract

Only general-purpose capabilities, which regular playback benefits from too:

1. **`TrackInfo.start_position_ms`**: a per-track start position; the paused handle is opened at that position during prefetch, so switching questions with `Skip` stays within a ≤ 300 ms gap.
2. **`TrackInfo.skip_leading_silence`**: skips leading silence with ffmpeg `silenceremove` when opening the handle (chained into the same filter graph as loudnorm; it happens during prefetch, adding no delay).
3. **`TrackInfo.open_early`**: opens the track (paused) as soon as it reaches the front of the queue, without waiting for the current track's last 15 seconds. Every quiz question is cut short, so this is what gets the next question's handle ready before the reveal.
4. **`Prepare(urls)` RPC**: a synchronous full resolve in the foreground (up to 25 per call, 2 at a time) that reports for each whether it can play plus its metadata (`track`, `artist`, length), writing the info cache (4-hour TTL, up to 256 entries). bot keeps only one `Prepare` in flight per server, so each server uses at most 2 yt-dlp slots and regular requests are never starved.

1–3 are cleared once the track starts, so later replays (previous, loop) always start from the beginning. The game uses the regular queue directly: the current track = this question; the next question (with `open_early`) is put at the front of the queue only **at this question's reveal**, and music-server opens it ahead of time and calls `make_playable` right away (Songbird doesn't resolve paused tracks on its own).

- While answering, the queue holds no next question: if this question's track ends early or fails, no other question's track plays after it (which would put question and audio out of sync).
- If this question's track ends (`FINISHED`) or fails while answering, the same clip is reopened once per question, and the answer timer keeps running.
- If this question's track ends during the reveal and music-server starts the next question by itself, it's `Pause`d and held, then `Resume`d when the next question starts, with no `skip`.
- The first question, paused during the countdown, also gets `make_playable`, so it's audible the moment it resumes.

## bot state and push

- The state machine lives in `bot/src/quiz/`, **in memory only**.
- SSE has its own `quiz` event (not part of `state`): every change sends the full public state (no answer before the reveal; during answering it adds only who has answered; at the reveal it keeps the choices to show who picked what), and `null` when the game ends.
- Mutating APIs keep the `Origin` check and strict JSON validation.

## Long-term stats

- The `quiz_player_stats` table (per server × user): games, wins, total points, correct / answered counts, total seconds for correct answers, best streak.
- Only games with **2 or more players** are recorded.
- The web charts page has a "Quiz" tab.

## Discord

- When a game starts, a "🎵 Quiz started" message is posted in the Now Playing channel (with a web link and the pool name); when it ends, the same message is edited into the podium.
- No new commands.

## Web

- Route `/g/:id/quiz`, shortcut `G Z`; a "Quiz" card on the home page (`homeOrder` includes `quiz`, next to radio by default) and a sidebar entry; while a game is running, a "Join quiz" banner shows at the top of every page.
- **Full-window theater**: `/g/:id/quiz` opens a full-window dark theater without the sidebar or player bar, covering setup, lobby, play, reveal, and results; `Esc` / the top-left button goes back to the server home page.
- UI sounds are synthesized with the Web Audio API (no audio files, no interference with the voice audio, one-click mute), covering lock-in, the last-3-seconds tick, rising tones for correct answers and streaks, wrong answers, and the podium fanfare.
- Answering: keyboard `1`–`4`; on phones, big 2×2 buttons; full screen is locked while answering and all playback controls are disabled (use Discord's per-user volume for personal volume).
- Respects `prefers-reduced-motion` (the blur-to-sharp cover becomes a fade-in).
- All copy is provided in both `en` and `zh-TW`.
- See "Quiz" in [`web/DESIGN.md`](../../web/DESIGN.md) for component details.
- The fake backend (`npm --prefix bot run dev:fake`) runs the real engine: pasting `https://example.test/quiz-mix` gives a set of fake songs with clean titles; after `/dev/perms?others=1` puts Aiko in voice, `/dev/quiz?action=join|answer&choice=N|end` makes her join, answer, or end the game; `FAKE_QUIZ_FAST=1` shortens the countdown and reveal (used by E2E).

## Backend-only features (not in the web console)

The `bot` API and scoring support these, but the web console doesn't expose them:

- **Power-ups** (once per player per game, used before answering, invisible to others until the reveal):
  - **Double Down**: ×2 if correct, −500 if wrong.
  - **50/50**: removes two wrong choices; the question's score is capped at 50%.
  - **Streak Shield**: keeps the streak on a wrong answer or timeout.
  - **Crowd Peek**: shows the share of each choice among players who have answered so far (no answer info; the later it's used, the more it shows but the lower the speed score).
- **Host mode (DJ-Pick)**: each participant picks one of their own playlists or liked songs in the lobby, and questions take turns between them; you can't answer your own question; when **some but not all** players answer correctly, the question's owner gets 500 points (rewarding "just hard enough" picks); the owner is shown at the reveal. When rebuilding the preparation list, already-prepared songs are excluded by candidate URL (a Spotify track's actual playback URL differs from its candidate URL).

## Tests and measurements

- Unit tests: scoring formula, distractor generation, title confidence, chorus location, every state machine transition, and no answer leaking through the API / SSE before the reveal.
- The fake backend runs the full flow with fake timers; Playwright E2E plays a whole game (lobby → answer → reveal → results → queue restore).
- music-server records each question's `gap_ms`; bot records lobby preparation time (first 3 ready and all ready).
