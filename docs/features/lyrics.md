# Synced lyrics and YouTube captions (M11 / M20)

> Implementation: `bot/src/lyrics/`, `music-server/src/source.rs` (`GetSubtitles`), `web/src/features/player/LyricsView.tsx`

## Core design principles

- **Fetched by the backend, one shared cache**: every external request (LRCLIB, YouTube timedtext) is made by `bot` and written to SQLite. Visitors' browsers never contact external sources directly, which keeps the strict CSP intact.
- **No lyrics beats wrong lyrics**: title cleanup and matching rules would rather report "not found" than show lyrics for the wrong song.
- **Manual captions first**: only manually uploaded YouTube `subtitles` are used; automatic speech recognition (`automatic_captions`) is **strictly ignored**.
- **Can be turned off**: with `LYRICS_ENABLED=false`, no lookups are made at all and the frontend hides the lyrics tab.

## Two sources with automatic fallback

1. **LRCLIB (primary source)**:
   - Tries in order: track metadata (`artist` + `track_name`) → title cleanup and bilingual splitting (`analyzeTitle`) → filtering `/api/search` candidates (duration ±3 s + normalized title match).
   - Background prefetch: on `TrackStarted` it looks the track up at low priority; if the track has been skipped and nobody is waiting, the lookup is aborted early so no quota is wasted. On 429 / 503 it pauses requests according to `Retry-After` and doesn't write to the cache.
2. **YouTube built-in captions (CC, secondary source)**:
   - Used automatically when LRCLIB has no `synced` lyrics.
   - Gets allowlisted timedtext URLs through `music-server`'s `GetSubtitles` RPC (reading the existing resolve cache first, so no extra yt-dlp cost), then `bot` downloads them and converts `json3` / WebVTT into standard LRC.
   - Picks the best language from the request's `Accept-Language` (for example, `zh-TW` prefers Traditional Chinese).

## Cache and wrong-lyrics reports

- `lyrics_cache` and `youtube_subtitles_cache` cache the two sources separately (up to 20,000 entries each; the oldest are evicted, `reported` entries are kept).
- A miss (`none`) is retried after 7 days by default, or after 1 hour if the lookup relied only on the title (before full metadata was available).
- When a user presses "Wrong lyrics", only the **current source / language** is marked `reported` (never retried); if another source is available, it switches automatically.

## Frontend behavior

- Lives in the "Lyrics" tab of the full-screen right panel (shortcut `Shift+L`); lyrics are requested only when the tab is opened and are cached on the frontend.
- The synced-lyrics lead time is a single constant (compensating for Discord voice latency). After the user scrolls manually, auto-follow pauses for 3 seconds and a "Back to current line" button appears.
- With control and within DJ rules, clicking any line `seek`s to that time.
- A source / language switcher appears when 2 or more sources are available.
