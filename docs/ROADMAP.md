# dcdj Roadmap

> Product goal: an open-source Discord music bot that anyone can self-host. The web console is the primary interface; Discord commands cover only the basics.
> Priorities: **listening experience > web console > social features > operations**.
> See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the system architecture and [`web/DESIGN.md`](../web/DESIGN.md) for the frontend design system.

## Core product decisions

- **Languages**: both the web console and Discord support `en` and `zh-TW`.
- **Deployment**: GHCR images + `docker-compose.yml` + `.env` + docs; no setup wizard. Licensed under MIT.
- **Persistence**: `bot` owns SQLite on a Docker volume; `music-server` stays stateless.
- **Permissions**: by default anyone in the bot's voice channel can control playback; a server can optionally restrict destructive actions to a DJ role.
- **Optional integrations**: Spotify links (metadata turned into a YouTube search) and yt-dlp cookies are both optional.
- **Discord command boundary**: new commands are limited to basic operations (`/previous`, `/clear`, `/play next:true`, `/playlist play`); playlist management, settings, history, and charts live only on the web.

## Planned

| # | Name | Scope | Depends on |
|---|---|---|---|
| M13 | Delta updates | SSE pushes incremental diffs instead of the full `state` (formerly M5c) | — |
| M25c | Quiz (party modes) | Party Mix (random per-round events + card-draw banner), Survival (3 hearts), red vs. blue Team Battle, progressive hints, lyric fill-in questions, preset cards at setup, and changing settings in the lobby without disbanding | M25b |
| M25d | Quiz (live social) | Floating emoji reactions (spectators included), live highlight ticker, richer Discord results summary | M25c |

Order: M25c → M25d → M13. For new feature proposals or ideas, open a feature request issue.

## Done

| # | Name | Summary | Spec |
|---|---|---|---|
| M6 | i18n foundation | Bilingual web and Discord (`en` / `zh-TW`) | — |
| M7 | Playback basics | Play next / play now / clear queue with undo; faster resolving; lazy Spotify link matching | [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| M8 | Storage and history | SQLite migrations, 1000-entry history per server, Spotify-style previous, queue snapshot restore | [`charts-and-history.md`](features/charts-and-history.md) |
| M9 | Three-tier settings | Personal / server / instance settings pages, DJ mode, Autoplay (YouTube Mix), loudnorm | [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| M10 | Playlists | Cross-server personal playlists, drag-to-reorder, save queue as playlist, URL import, `/playlist play` | [`playlists-and-favorites.md`](features/playlists-and-favorites.md) |
| M11 | Synced lyrics | LRCLIB synced lyrics proxy, matching, and SQLite cache | [`lyrics.md`](features/lyrics.md) |
| M12 | Open-source release | MIT license, multi-arch GHCR images and tag release flow, config check (`check-config`), English self-hosting docs, `CONTRIBUTING.md`, `SECURITY.md`, issue templates | [`docs/README.md`](README.md) |
| M14 | Shared playlists and home | Playlists shared to chosen servers (read-only view / play / copy) and home page card rows | [`playlists-and-favorites.md`](features/playlists-and-favorites.md) |
| M15 | Server charts | Separate `plays` table (counted at 30 s or half the track), top songs / requesters, trending this week | [`charts-and-history.md`](features/charts-and-history.md) |
| M17 | Full-screen effects | Five-color k-means palette from the cover, six background styles, automatic contrast scrim | [`web/DESIGN.md`](../web/DESIGN.md) |
| M18 | Liked songs | Cross-server "Liked Songs", one-click heart everywhere, sharing and undo | [`playlists-and-favorites.md`](features/playlists-and-favorites.md) |
| M19 | Custom home section order | Reorder home sections by drag or keyboard, hide sections, synced across devices | [`charts-and-history.md`](features/charts-and-history.md) |
| M20 | Advanced lyrics | YouTube manual captions (CC) as fallback, source/language switching, and wrong-lyrics reports | [`lyrics.md`](features/lyrics.md) |
| M21 | Listen together | Full-screen "Listeners" tab and live listener list (DJ / on-web badges) | [`room-presence.md`](features/room-presence.md) |
| M23 | Room presence and live activity | Full-screen room pill, floating activity strip at bottom left, avatar stack in the player bar, and 20-entry room activity | [`room-presence.md`](features/room-presence.md) |
| M24 | Radio (rebuilt) | 7 built-in genre stations (static `stations.json`), virtual-tail playback model, SQLite station pools and warmed opening tracks, stronger prefetching, and fast skipping of broken tracks (replaces the removed M16) | [`radio.md`](features/radio.md) |
| M25a | Quiz (core) | Four-choice core loop, server-side timing with speed/streak scoring, lobby pre-resolving with spare tracks, chorus located via lyrics, reveal animation and results, spoiler protection, long-term stats; music-server start position / leading-silence skip / `Prepare` RPC | [`quiz.md`](features/quiz.md) |
| M25b | Quiz (question types + immersive theater) | Separate "guess the song / guess the artist" question types, full-window quiz theater (`QuizTheater`), Web Audio UI sounds, results highlights and "save as playlist"; power-ups and host mode remain only in `bot`, not on the web | [`quiz.md`](features/quiz.md) |

Gaps in the numbering are expected: M0–M5 were early pre-release milestones (core playback and the first web console), and M16 / M22 were the old radio and quiz, since removed and replaced by the M24 / M25 rebuilds. The table lists current features only.

## Not planned or deferred

- Vote skip, collaborative playlist editing, EQ / filters, audio visualizers, live streaming, setup wizard.
- Quiz power-ups (Double Down / 50/50 / Streak Shield / Crowd Peek) and host mode: the `bot` API and scoring remain, but the web no longer offers them since the theater redesign.
- Quiz endgame comeback, extreme intro, post-game score chart, per-round recap, and party titles (the theater results show only three highlights: fastest correct answer, longest streak, and perfect game).
