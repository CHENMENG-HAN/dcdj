# Listen together and live room activity (M21 / M23)

> Implementation: `bot/src/web/hub.ts`, `bot/src/web/roomActivity.ts`, `bot/src/web/listeners.ts`, `web/src/features/player/ListenersView.tsx`, `web/src/lib/roomActivity.ts`

## Data sources and live push

- **No extra intents, nothing persisted**:
  - The listener list combines `directory.botChannelHumans(guildId)` (humans in the bot's voice channel) with `GuildHub.viewerIds(guildId)` (users with an open SSE connection to that server), flagged with `dj` and `inWeb`.
  - The voice channel name is read straight from the existing voice cache (`botChannelName`).
  - Room activity is kept by a pure in-memory ring buffer (`RoomActivityStore`) inside `GuildHub`, holding the latest **20 entries** per server, cleared when the bot leaves the voice channel.
- **Cheap SSE events**:
  - When members join or leave voice, DJ settings change, or SSE connections come and go, only a `listeners` event is pushed; new activity pushes only an `activity` event, without triggering extra gRPC `GetQueue` calls.
  - Activity events carry structured data (`kind`, `actor`, `title`, `count`, `placement`, `restarted`), and the frontend builds the sentence in the current language.

## What activity includes, privacy, and deduplication

- **Included**: members joining / leaving the bot's voice channel, requests / play next / play now (web and Discord), skip and previous, liking the current track.
- **Excluded**: seeking, pause / resume, clear, shuffle, loop, autoplay toggles.
- **Like activity privacy and deduplication**:
  - Broadcast only for a new like, when the user's preference is `shareLikeActivity !== false` (on by default in personal settings), the user is in the bot's voice channel, and the liked track's `trackKey` matches the currently playing track.
  - The same track is broadcast only once per user (so toggling the heart can't spam the feed), and no other private likes are exposed.

## Frontend presentation

- **Full screen**: a room pill at top center (voice channel name + up to 4 overlapping avatars and `+N`; the requester gets an accent ring, and it pulses softly on activity); others' activity appears as a subtle floating strip at bottom left (up to 2 items, fading after about 3.8 s, no toasts); the right "Listeners" tab (shortcut `U`) lists the voice channel header, the listeners, and the full 20-entry log (including your own actions).
- **Bottom player bar**: when a track is playing and there are listeners, an overlapping avatar stack appears; clicking it opens full screen on the "Listeners" tab. The main view only pulses without popping text; hover / focus shows the listeners and the latest activity.
- Respects `prefers-reduced-motion: reduce` (no pulsing or movement).
