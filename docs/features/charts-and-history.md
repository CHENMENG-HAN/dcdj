# Play history, charts, and home sections (M8 / M14 / M15 / M19)

> Implementation: `bot/src/plays.ts`, `bot/src/history.ts`, `bot/src/database.ts` (history and chart queries), `web/src/features/home/`, `web/src/features/charts/`, `web/src/features/history/`

## Play history and queue restore

- **History (`history`)**: one entry per `TrackStarted` (Spotify tracks record the YouTube URL actually played); each server keeps the latest **1000 entries**. The web supports an "All / Mine" filter and cursor pagination.
- **Queue restore (`saved_queue`)**:
  - The snapshot is updated periodically during playback and cleared on an explicit stop or when playback finishes naturally.
  - When the bot leaves after being alone in the channel too long, or `music-server` restarts, the snapshot is kept for 24 hours for restoring (if `music-server` restarted, the snapshot is under 2 minutes old, and the original channel still has humans, the bot restores it automatically and seamlessly).
  - Starting new playback discards the old snapshot (no merging).

## Server charts (`plays`)

- **Why it's separate from `history`**: `history` keeps only 1000 entries, which isn't enough for long-term charts; `plays` has no row limit, and the initial migration imported existing history.
- **Qualifying play (`bot/src/plays.ts`, a pure state machine)**:
  - Tracks each song's start time and accumulated pause time, and computes the actual listening time `listened` at the end.
  - A row is written only when the track finished naturally (`FINISHED`) or `listened >= min(30 s, half the track length)` (30 s when the length is unknown); the track playing when the bot restarts is not counted.
  - With looping, every completed play counts once.
- **Chart rules**:
  - Rolling windows: this week (7 days), this month (30 days), all time. Standard competition ranking (1, 1, 3), up to 50 entries.
  - **Top songs** count all qualifying plays (including autoplay); **top requesters** exclude `autoplay`, and a server setting can turn requester charts off (the API then returns 404 and the tab is hidden).

## Home page and personalized section order

- The home page (`/g/:id`) aggregates all card rows through a single `GET /api/g/:id/home`. The default order is:
  1. Liked songs (latest 12)
  2. Server's shared playlists (including shared liked songs)
  3. My playlists (with a pinned "Liked Songs" card first)
  4. Trending this week (top 10)
  5. Recently played (latest 12, deduplicated by `url`)
- Empty rows are hidden automatically. Sections can be reordered with drag handles or the keyboard `↑ / ↓`, hidden individually, or reset in one click. The preference is synced to `localStorage` and `user_prefs` (unknown old section IDs are ignored).
