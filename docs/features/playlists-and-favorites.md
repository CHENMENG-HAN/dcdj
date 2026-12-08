# Playlists, sharing, and liked songs (M10 / M14 / M18)

> Implementation: `bot/src/playlists.ts`, `bot/src/favorites.ts`, `bot/src/sharedPlaylists.ts`, `web/src/features/playlists/`, `web/src/features/favorites/`

## Ownership and permission boundaries

- **Cross-server personal assets**: custom playlists (`playlists`) and "Liked Songs" (`user_favorites`) belong to **the user**, shared across every server.
  - Management actions (create, edit, reorder, import, like / unlike, share) only require signing in; **no voice-channel control or DJ permission is needed**.
  - Only **adding to the queue** requires being in the bot's voice channel and following DJ rules (in DJ mode, non-DJs can only add to the end of the queue).
- **Liked songs vs. custom playlists**:
  - Liked songs are stored separately, don't count toward the `maxPlaylists` limit, can't be deleted or renamed, and are sorted newest first by like time (no manual reordering); their capacity uses `maxPlaylistSize`.
  - Custom playlists are deduplicated by `url` and support manual drag and `Ctrl+↑/↓` reordering.

## Sharing rules

- Playlists (`playlist_shares`) and liked songs (`favorite_shares`) are private by default. The owner can share them to chosen servers "that both they and the bot are in"; there is no site-wide public sharing.
- **Live and membership checks**:
  - Shared content is always the owner's latest version (not a snapshot).
  - Reads check that the owner is still a member of the server (10-minute membership cache); it's hidden automatically after they leave and comes back when they return.
- **Other people's shared items**:
  - Shared liked songs are merged into the server's shared playlist view as `fav:<ownerId>`.
  - Other members can view them read-only, add them to the queue, or copy them into an independent playlist of their own (the sharing setting is not copied); opening your own shared item redirects to the editable personal page.

## Import and Discord integration

- **One-time import**: YouTube playlists and SoundCloud `/sets/` go through `music-server`'s `Resolve` RPC; Spotify albums / playlists go through `bot`'s Spotify module (storing the Spotify URL and a `searchQuery`, matched to YouTube lazily at play time). After import it's an independent static playlist that doesn't sync with the source. Spotify playlists come from the public embed page, which has no per-track covers, and the Web API can no longer look up many tracks at once: in the background (`SpotifyCovers`, at startup and once a minute) `bot` looks up Spotify tracks without covers in playlists and liked songs one by one and writes back what it finds. Tracks it can't find aren't retried until restart; failures such as rate limits wait for the next round.
- **Save queue as playlist**: any member who can view the server can save the current queue as a new playlist (no playback control needed).
- **Discord `/playlist play`**: autocomplete shows, in order, "Liked Songs" (if any) → your own playlists → playlists and liked songs others shared to that server.
