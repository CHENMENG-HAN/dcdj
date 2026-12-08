# dcdj Architecture

> This document covers dcdj's service split, cross-service contracts, data layer overview, and core invariants.
> **The code is the single source of truth for detailed fields** (API schema in `bot/src/web/server.ts`, database tables in `bot/src/database.ts`, gRPC contract in `proto/music.proto`). This document records only the high-level structure and key design rationale.

## 1. Service topology

```
Discord ◄── Gateway ──► bot (Node 22+ / TypeScript)
                           ├── discord.js (slash commands, Now Playing buttons, voice state forwarding)
                           ├── Fastify Web API + SSE + static frontend (web/dist)
                           ├── SQLite (better-sqlite3, WAL mode)
                           └── gRPC client (Bearer token, internal network only)
                                 ▼
                        music-server (Rust / tonic + Songbird + yt-dlp)
                           ├── In-memory queues, playback state, and audio pipeline
                           ├── yt-dlp search / resolve / subtitle reading
                           └── Discord voice connections (with DAVE end-to-end encryption)
```

### Responsibilities

- **`music-server/` (stateless audio engine)**:
  - Holds each server's voice connection, in-memory queue, and playback state (Lavalink style); never reads or writes the database.
  - Queues and voice connections are lost on restart; `bot`'s `saved_queue` snapshot handles automatic or manual restore.
  - When YouTube asks to "confirm you're not a bot", it enters a 15-minute cooldown: no yt-dlp calls in the meantime (cached tracks and tracks with info already in hand still play). The failed track stays at the front of the queue and playback stops; `bot` is notified with `TrackError.message = "youtube is temporarily blocking this server"`, so the queue is not drained by skipping one track after another.
  - The optional YouTube cookies (`MUSIC_YTDLP_COOKIES`, from the read-only mounted `cookies/`) apply to every yt-dlp call: each call uses a temporary 0600 copy that is deleted afterwards and never written back. If the file can't be read, it logs a warning and runs without cookies.
  - It offers only general-purpose capabilities to higher-level features and never adds a separate playback path for one feature: `Warm` (background pre-warming of yt-dlp info, used for radio opening tracks) and `Prepare` (foreground resolving that reports whether each track can play, used by the quiz) share the 4-hour info cache.
  - The stream format is `bestaudio/best[height<=480]/best`: when there is no audio-only format (YouTube's "SABR-only" experiment, common on accounts with cookies) it falls back to a muxed format. Only when stored info confirms an audio-only format is the stream handed to Songbird directly; otherwise audio is always extracted through ffmpeg (`-vn`).
- **`bot/` (Discord gateway + web backend + persistence)**:
  - Owns the SQLite database and all business rules (permissions, DJ mode, settings, playlists, liked songs, history, charts, lyrics cache), plus the game/playback logic for radio (`bot/src/radio/`) and the quiz (`bot/src/quiz/`).
  - The embedded Fastify server serves `/api/*`, `/auth/*`, `/api/g/:id/events` (SSE), and the built frontend.
  - Without `DISCORD_CLIENT_SECRET`, the web console doesn't start, but the Discord bot still runs on its own.
- **`web/` (React 19 SPA console)**:
  - A pure frontend app; see [`web/DESIGN.md`](../web/DESIGN.md) for the design system and component rules.
  - With `bot`'s `npm run dev:fake`, it can be fully developed and run through Playwright E2E without Discord or `music-server`.

## 2. Cross-service contracts and real-time updates

- **gRPC contract (`proto/music.proto`)**:
  - `music-server`, `bot/src/musicClient.ts`, and `bot/src/proto.test.ts` must stay in sync (enforced by `bot` unit tests).
  - When `bot` starts, and when it detects a `music-server` restart, it re-sends the instance limits (`SetLimits`) and each server's `loudnorm` setting.
- **Web API and SSE (`bot/src/web/`)**:
  - Auth: Discord OAuth2 (`identify` scope only + PKCE + single-use `state`). The Discord access token is revoked right after reading the identity; only a signed `httpOnly` cookie is used.
  - Real-time push (`bot/src/web/hub.ts`): each server's SSE stream pushes `state` (playback state and access), `tick` (progress correction), `access` (voice / DJ permission changes), `listeners` (listener list), `activity` (room activity), `quiz` (public quiz state, without the answer before the reveal), and `notice` (notifications).
  - Permissions are checked live against Discord voice and member state on every request and event, never from a cached static token.

## 3. SQLite data layer overview (`bot/src/database.ts`)

Ordered migrations are tracked with `PRAGMA user_version` (see `bot/src/database.ts` for the current schema). Tables are grouped by responsibility:

| Group | Tables | Purpose |
|---|---|---|
| Playback and restore | `history`, `saved_queue` | Latest 1000 play-history entries per server; a snapshot restorable for 24 hours after going idle or a `music-server` restart |
| Charts | `plays` | Long-term count of qualifying plays (see [`docs/features/charts-and-history.md`](features/charts-and-history.md)) |
| Three-tier settings | `user_prefs`, `guild_settings`, `instance_settings` | Personal cross-device preferences, server settings (DJ / Autoplay / volume / idle / loudnorm / requester charts), deployer limits and defaults |
| Playlists and liked songs | `playlists`, `playlist_tracks`, `playlist_shares`, `user_favorites`, `favorite_shares` | Cross-server personal playlists, liked songs, and sharing to servers (see [`docs/features/playlists-and-favorites.md`](features/playlists-and-favorites.md)) |
| Radio | `radio_pool`, `radio_pool_meta`, `radio_blacklist` | Each station's track pool and rebuild time, temporary blacklist of broken tracks (see [`docs/features/radio.md`](features/radio.md)) |
| Quiz stats | `quiz_player_stats` | Long-term quiz stats per server × user (see [`docs/features/quiz.md`](features/quiz.md)) |
| Quiz history | `quiz_played` | Recent answers per server (keyed by URL and by title + artist), so new games prefer songs not played yet (see "No repeats" in [`docs/features/quiz.md`](features/quiz.md)) |
| Lyrics cache | `lyrics_cache`, `youtube_subtitles_cache` | Shared cache for LRCLIB and YouTube manual captions, including wrong-lyrics report flags (see [`docs/features/lyrics.md`](features/lyrics.md)) |

> Room activity (`RoomActivityStore`) is a **pure in-memory ring buffer** and is never written to SQLite.

## 4. Core permission and playback rules

- **Three-tier settings**:
  1. **Personal preferences** (`user_prefs`): theme, language, default full-screen panel, background effect, home section order / hidden sections, and whether to share like activity.
  2. **Server settings** (`guild_settings`): changing them requires Discord's "Manage Server" permission.
  3. **Instance settings** (`instance_settings`): accessible only to `OWNER_IDS` from `.env`; secrets (tokens / secrets) live only in `.env` and never appear in the API or database.
- **DJ mode** (`bot/src/dj.ts`, `web/src/lib/requester.ts`):
  - Applies only when DJ mode is on **and** a DJ role is set.
  - A user is a DJ if they have that role, have "Manage Server", or are the only human in the bot's voice channel.
  - Non-DJs can add to the end of the queue, pause / resume, go to the previous track, and act on **their own requests** or **tracks added by autoplay**; all other destructive and global controls are DJ-only.
- **Autoplay** (`bot/src/autoplay.ts`):
  - When the queue is about to run out, it picks a track from the YouTube Mix (`Related` RPC) that is not in the last 50 history entries or the current queue, adds it to the end, and marks the requester as `autoplay`.
  - It doesn't add tracks while track or queue loop is on; after a user clears or stops, it pauses until the next request.

## 5. Security and invariants

- **Strict CSP**: `script-src 'self'`, `style-src 'self'`; no inline scripts or inline styles. The anti-flash script is the external static file `web/public/theme-init.js`.
- **Same-origin cover proxy**: every track cover must go through `/api/cover` (allowlisted hosts, no redirects, raster images only, size and timeout limits); the browser never loads external image URLs directly. `size=large` is supported for full screen and previews.
- **Input and origin validation**: every mutating web API checks that `Origin` matches `PUBLIC_URL`, and validates JSON bodies with strict types, rejecting unknown fields (no implicit coercion).
- **Outbound requests**: yt-dlp always runs with the generic extractor disabled and only handles sites with a dedicated extractor, so user-pasted URLs can't be used to probe the internal network (SSRF). `X-Forwarded-For` is trusted only for the nearest `TRUST_PROXY` proxy hops.
- **Logging and privacy**: cookies, authorization codes, tokens, and sensitive query parameters are never logged; non-members always get 404 from `/api/g/:id/*` to prevent membership probing.
- **Bilingual i18n**: both `bot` and `web` support `en` and `zh-TW`; any new user-facing copy must be added to both.

## 6. Feature specs

- [Synced lyrics and YouTube captions](features/lyrics.md)
- [Playlists, sharing, and liked songs](features/playlists-and-favorites.md)
- [Listen together and live room activity](features/room-presence.md)
- [Play history, charts, and home sections](features/charts-and-history.md)
- [Radio](features/radio.md)
- [Music quiz](features/quiz.md)
