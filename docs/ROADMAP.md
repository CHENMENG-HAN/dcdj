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
- **Discord command boundary**: Discord commands cover basic playback only (including `/previous`, `/clear`, `/play next:true`, `/playlist play`); playlist management, settings, history, and charts live only on the web.

## Planned

Nothing is scheduled yet. For new feature proposals or ideas, open a feature request issue.

## Current features

| Area | Summary | Spec |
|---|---|---|
| Playback | Play next / play now / clear queue with undo, previous track, lazy Spotify link matching, Autoplay (YouTube Mix), loudnorm | [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| History and restore | 1000-entry history per server, queue snapshot restore | [`charts-and-history.md`](features/charts-and-history.md) |
| Settings | Personal / server / instance settings, DJ mode | [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| Playlists and liked songs | Cross-server personal playlists and "Liked Songs", reordering, save queue as playlist, URL import, sharing to chosen servers, `/playlist play` | [`playlists-and-favorites.md`](features/playlists-and-favorites.md) |
| Charts and home | Server charts (top songs / requesters, trending this week), home page card rows with custom order | [`charts-and-history.md`](features/charts-and-history.md) |
| Lyrics | LRCLIB synced lyrics with YouTube manual captions as fallback, source/language switching, wrong-lyrics reports | [`lyrics.md`](features/lyrics.md) |
| Full-screen player | Cover-based color palette, six background styles, automatic contrast scrim | [`web/DESIGN.md`](../web/DESIGN.md) |
| Listen together | Live listener list, room pill, avatar stack, and room activity feed | [`room-presence.md`](features/room-presence.md) |
| Radio | 7 built-in genre stations (deployer-supplied playlists), SQLite station pools, warmed opening tracks, fast skipping of broken tracks | [`radio.md`](features/radio.md) |
| Music quiz | Four-choice "guess the song / guess the artist" with speed and streak scoring, full-window quiz theater, UI sounds, spoiler protection, results highlights, save as playlist, long-term stats | [`quiz.md`](features/quiz.md) |
| Self-hosting | i18n (`en` / `zh-TW`), multi-arch GHCR images, config check (`check-config`), self-hosting docs | [`docs/README.md`](README.md) |

