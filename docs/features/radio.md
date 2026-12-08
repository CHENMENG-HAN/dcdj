# Radio (M24)

> A rebuild that replaces the M16 radio removed on 2026-12-01. Implementation: `music-server/src/{player,source}.rs`, `bot/stations.json`, `bot/src/radio/` (`radio.ts` playback and background work, `store.ts` SQLite, `stations.ts` config file), `web/src/ui/{RadioCard,RadioMenu,StationIcon}.tsx`, `web/src/hooks/useRadioStations.ts`, `web/src/lib/radio.ts`
> API: `GET /api/radio/stations`, `PUT /api/g/:id/radio` (`{ stationId }`), `DELETE /api/g/:id/radio`; SSE `state.radio = { stationId } | null`.
> **Smoothness** comes first; "fun" and "immersion" come second. Any feature that would break the performance budget below is not built.

## Performance budget (acceptance criteria)

In a Docker deployment, starting each station 10 times, every P50 must be met:

| Metric | Budget | Measured by |
|---|---|---|
| Click → first sound | ≤ 2 s | bot `radio start` timing + music-server `startup_ms` |
| Silence between tracks | ≤ 300 ms | music-server `gap_ms` |
| Switching stations (radio track → first sound of the new station) | ≤ 2 s | same as "click → first sound" |
| Click → UI feedback | ≤ 100 ms | optimistic update, without waiting for HTTP / SSE |
| Broken track skipped | ≤ 3 s | music-server `TrackError` event time |

## Lessons from the old version (M16)

The old version was slow because it "waited on yt-dlp in the critical path": a cold start awaited expanding the whole playlist, the first track needed a full extraction on the spot, switching stations waited for the current track to finish, `moveTrack` invalidated prefetching, and every refill took 4+ gRPC round trips. Its complexity came from four sources (radio / playlists / liked songs / others' liked songs), radio state persisted in SQLite, a station management UI, and several layers of concurrency control. The new version removes each of these.

## Scope

- **Built-in genre stations only**: Mandopop, J-pop, K-pop, Western pop, Lo-fi, Chill / Jazz, and Anime — 7 stations.
- Defined in a static JSON file (`id`, bilingual names, 2–3 colors, a Phosphor icon name, 1–2 YouTube playlist URLs). **No playlists are built in**: the repo ships only `bot/stations.example.json` (the 7 stations' names, colors, icons, and placeholder sources). Deployers copy it, fill in their own playlists, and put it at `bot/stations.json` or point `RADIO_STATIONS_FILE` at it. Without the file, radio is off (the web hides the radio section); if `RADIO_STATIONS_FILE` points to a missing or malformed file, the bot refuses to start. **There is no management UI.**
- The station pool and blacklist tables use regular migrations (M24). Removing M16 / M22 (the pre-release versions) deleted 3 migrations from the middle of the list (old indexes 9, 14, 15). When `Database` opens and finds the old `radio_stations` table, it uses `legacyUserVersion` to map `user_version` back to the current numbering and, in the same transaction, drops `radio_stations`, `guild_radio`, and `quiz_stats`.
- Available only in the web console; **no new Discord commands**.
- Not built: playing playlists / liked songs as radio, a tuner dial UI, Discord announcements, DJ voice links (TTS).

## Playback model: the virtual tail

- Radio is a per-server **mode** (`state.radio = { stationId } | null`). Turning it on pauses autoplay; turning it off returns to the server's own autoplay setting.
- Radio tracks are **not pre-loaded into the queue**: only when the queue runs out does the bot put "the next radio track" at the front of the queue (never more than 1), with no more `moveTrack`.
- Manually requested tracks enter the queue as usual and take priority; radio resumes when the queue is done.
- A radio track's `requested_by` is `radio:<station id>` (early M24 history has only `radio`): it's written to history and counts toward top songs, but **not as a requester** (same rule as `autoplay`). The web's history, recently played, and queue show the station name as the requester.
- **Switching stations**: if the current track is a radio track, it's replaced immediately by the new station's opening track (`PLACEMENT_NOW`); if it's a manually requested track, it isn't interrupted and the new station follows it.
- **Ending**: idle leave, a manual stop, or clearing the queue turns radio off; radio is **not restored** after a bot restart (radio mode lives only in memory).
- **Permissions**: starting / switching / stopping a station follows the same rules as play and skip (DJ-only when DJ mode is on).

## Picking tracks

- **Station pool**: at bot startup, each station's playlists are expanded in the background with `Resolve` (`background: true`) and written to SQLite (video ID, title, length, and cover only); refreshed in the background every 6–12 hours, keeping the old pool on failure. **Starting a station only reads SQLite and never waits on yt-dlp in the critical path.**
- **Pool filtering**: live streams, tracks over 10 minutes, unknown lengths, and `[Deleted video]` / `[Private video]` are always dropped.
- **Shuffle bag**: one in-memory shuffle bag per server × station, reshuffled only after the whole bag has played; the server's last 50 history entries are also skipped.
- **Two kinds of failure**:
  - **Fails during preparation** (removed from the front of the queue before playing, usually region locks, deletions, or copyright blocks): skipped silently and blacklisted for 30 days, **not counted by the circuit breaker**. More than 5 in a row is treated as an external outage: no more blacklisting, and the next pick waits 30 seconds, so the pool isn't drained and yt-dlp doesn't spin.
  - **Fails after starting**: blacklisted for 7 days and counted by the circuit breaker.
- **Circuit breaker**: when 3 radio tracks in a row fail after starting on the same server (with none finishing or being skipped in between), it's treated as an external outage and that server's radio is turned off automatically; the 3rd track is not blacklisted.
- **YouTube block** (`TrackError.message` is the YouTube block message): not a track problem, so radio is turned off right away with no blacklisting and no more refills, avoiding repeated failures during the cooldown.
- **Stay quiet**: radio track failures don't produce web notices or "can't play" messages in Discord.
- **Source changes**: the station pool records the playlists it was built from; when `stations.json` changes a source, the next background check (≤ 5 minutes) rebuilds it and clears the old pool's shuffle bags and opening track.
- **Choosing playlists**: besides checking that the playlist exists and tracks are ≤ 10 minutes, sample a few tracks with a full resolve (without `--flat-playlist`) to confirm they play. Anime OP / ED uploads from official labels are often Japan-only; in testing, 30–60% couldn't play.

## Warming and prefetching

- **Opening track**: each station always has "the first track for the next start", and the bot calls `Warm` in the background so music-server runs `yt-dlp -j` ahead of time and caches the info (valid within the 4-hour TTL). Starting the station streams the first track without extraction; once the opening track is used, the next one is picked and warmed right away.
- **Next track**: the station's next track goes to the front of the queue as soon as the current track starts; music-server's existing `prepare_front` fetches its info, then opens a paused handle `PREFETCH_LEAD` before the current track ends.
- **music-server prefetch improvements** (regular playback benefits too):
  - If the front of the queue changes after prefetching started, it prefetches the new front instead of giving up.
  - Tracks too short for the prefetch lead are prefetched right at the start.
  - When the track length is unknown, it's filled in from the fetched info before scheduling the prefetch.
- **Background work yields**: `Warm` and background `Resolve` together use at most 1 yt-dlp slot at a time (out of 4 by default), and only take a slot when one is free instead of queueing on the semaphore, so they never get ahead of user requests that arrive later.

## Fast skipping of broken tracks

- `EnqueueTracks.start_timeout_ms`: radio tracks use a 3-second start timeout instead of the default 20 seconds, with no retry on timeout.
- If a radio track's info can't be fetched in `prepare_front`, it's removed from the queue right away with a `TrackError`, instead of failing only when its turn comes.

## Web presentation

- The home page gets a "Radio" card row (first by default; `homeOrder` gains `radio`, and sections missing from an old order are appended at the end by both backend and frontend): each station is shown as a color gradient + icon (no external images); click to start, click the playing station again to stop.
- The right side of the player bar has radio controls: when off, a radio icon button (opens the station menu); when on, a "station icon + name" pill that temporarily replaces the autoplay button (the listener count is already shown by the player bar's avatar stack, so the pill doesn't repeat it); full screen shows the pill too.
- The station list (`GET /api/radio/stations`) is fetched once per page; while a station is still being prepared, it's fetched again when the window regains focus.
- While a radio track plays, the full-screen background effect uses the station colors.
- Starting, switching, and stopping use **optimistic updates**, rolling back with a toast on failure.
- SSE gains only one small field, `state.radio`; M13 delta updates are not part of this, and measurements will decide whether to pull them forward.

## Measurements

- music-server: for each track start, records `startup_ms` (start opening → Songbird `Playable`), `prefetched`, and `gap_ms` since the previous track ended.
- bot: records the time from receiving a start / switch station API request to `TrackStarted`.
