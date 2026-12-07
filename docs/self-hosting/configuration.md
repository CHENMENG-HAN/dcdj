# Configuration

All settings live in `.env`, next to `docker-compose.yml`. [`.env.example`](../../.env.example) lists every one with a short comment. After changing `.env`, apply it with:

```sh
docker compose up -d
```

Settings that people change while dcdj runs, such as DJ roles, autoplay or the queue limit, are made in the web console instead. They are stored in the database. See [Settings in the web console](#settings-in-the-web-console).

## Check your configuration

If a setting is wrong, the bot lists every problem it found and refuses to start. You can also check at any time:

```sh
docker compose run --rm bot check-config
```

Besides the settings themselves, this reads the radio stations file, checks that the database directory is writable, signs in to Discord with `DISCORD_TOKEN`, checks that the music server answers with the same `MUSIC_AUTH_TOKEN`, and extracts a test song. It exits with code 1 when any check fails; a test song that cannot be extracted is only a warning.

## Required

| Variable | Description |
|---|---|
| `DISCORD_TOKEN` | The bot token from the Developer Portal. See [Discord setup](../getting-started/discord-setup.md). |

## Created on first start

With Docker Compose you can leave these unset. dcdj creates random values on the first start and keeps them in its volumes. Set them in `.env` only to choose your own.

| Variable | Description |
|---|---|
| `MUSIC_AUTH_TOKEN` | A shared password between the bot and the music server. Unset, the music server creates one in the `dcdj_secrets` volume and the bot reads it from there. Without Docker it is required: generate a long random string, for example with `openssl rand -hex 32`, and give both services the same one. |
| `SESSION_SECRET` | Signs the web console's login cookies. Unset, the bot creates one next to the database. If you set it, use at least 32 random characters, for example `openssl rand -hex 48`. Changing it logs everyone out. |

## Discord

| Variable | Default | Description |
|---|---|---|
| `COMMAND_SCOPE` | `global` | `global` registers the slash commands in every server the bot is in. A first registration can take a while to appear. `guild` registers them only in `DEV_GUILD_ID`, where they appear at once. Use `guild` for development. |
| `DEV_GUILD_ID` | | The development server's ID. Required when `COMMAND_SCOPE=guild`. |
| `OWNER_IDS` | | Comma-separated Discord user IDs of the people who run this instance. Only they can open the owner page of the web console. With none set, nobody can. |

## Web console

The web console stays off until `DISCORD_CLIENT_SECRET` is set. [Expose the web console](web-console-access.md) walks through these settings.

| Variable | Default | Description |
|---|---|---|
| `DISCORD_CLIENT_SECRET` | | The OAuth2 client secret from the Developer Portal. Setting it turns the console on. |
| `PUBLIC_URL` | `http://localhost:3235` | The address people open the console at, without a trailing slash. Must use `https`, except for `localhost`. |
| `TRUST_PROXY` | `1` | How many reverse proxies in front of the console to trust for the client address (used for rate limits). `0` when browsers connect directly, `1` for one proxy, `2` for two (for example Cloudflare in front of Caddy). |
| `DISCORD_CLIENT_ID` | the bot's application ID | Only needed if the console logs in through a different application. |
| `WEB_HOST`, `WEB_PORT` | `127.0.0.1`, `3235` | Where the console listens. Docker Compose sets these itself; leave them alone. |

## Database

| Variable | Default | Description |
|---|---|---|
| `DATABASE_PATH` | `./data/dcdj.sqlite` | The SQLite database. Docker Compose sets this to `/repo/bot/data/dcdj.sqlite`, in the `dcdj_data` volume. |

The database holds the server settings, playlists, liked songs, play history, charts, the saved queues and the lyrics cache. See [Back up the database](operations.md#back-up-the-database).

## Limits and defaults

These are **initial values**. Owners can change them on the owner page of the web console; the changed values are stored in the database and win over these variables.

| Variable | Default | Description |
|---|---|---|
| `MUSIC_MAX_QUEUE` | `500` | Songs per server queue. |
| `MUSIC_MAX_TRACK_SECS` | `10800` | Longest song accepted, in seconds (3 hours). |
| `MUSIC_MAX_PLAYLIST_TRACKS` | `100` | Songs taken from one playlist link, including Spotify albums and playlists. |
| `IDLE_LEAVE_SECONDS` | `300` | Leave the voice channel after being idle or alone this long (60–3600). |

## Music server

| Variable | Default | Description |
|---|---|---|
| `MUSIC_YTDLP_CONCURRENCY` | `4` | How many `yt-dlp` lookups run at once. |
| `MUSIC_YTDLP_UPDATE_HOURS` | `24` | Run `yt-dlp -U` at startup and then this often. `0` turns it off. |
| `MUSIC_YTDLP_COOKIES` | | A cookies file for `yt-dlp`. See [YouTube cookies](#youtube-cookies). |
| `MUSIC_YTDLP_EXTRA_ARGS` | | Extra arguments for `yt-dlp`. |

The music server can also read these from a `config.toml` file. See [`music-server/config.example.toml`](../../music-server/config.example.toml). Environment variables win over the file, and `MUSIC_AUTH_TOKEN` is accepted only as an environment variable.

`yt-dlp` runs with its generic extractor turned off, so a pasted link cannot make the server fetch an arbitrary address, such as one on your local network. If you trust everyone who can use the bot and want to play direct links to audio files, add `--use-extractors all` to `MUSIC_YTDLP_EXTRA_ARGS`.

## Optional features

### Spotify links

With Spotify credentials set, `/play` and the console's search accept Spotify track, album and playlist links. dcdj reads the song titles from Spotify, then plays a matching song found by `yt-dlp`; Spotify itself cannot be streamed. Without credentials, Spotify links are refused and nothing else changes.

1. Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard). Any redirect URI works, for example `http://127.0.0.1:3235`. Choose **Web API**.
2. Copy the **Client ID** and **Client secret** into `.env`. Set both or neither.

   ```sh
   SPOTIFY_CLIENT_ID=...
   SPOTIFY_CLIENT_SECRET=...
   ```

Playlists are read from Spotify's public embed page, because the Web API no longer lists other users' playlists. Only their first 100 songs are read. Local files and podcast episodes are skipped.

### Synced lyrics

The web console shows synced lyrics that the bot looks up on [LRCLIB](https://lrclib.net) and caches in the database. To never contact LRCLIB, and hide the lyrics tab:

```sh
LYRICS_ENABLED=false
```

### Radio

The radio plays endless themed stations from playlists you choose. No stations are built in.

1. Copy [`bot/stations.example.json`](../../bot/stations.example.json) to `stations.json` next to `docker-compose.yml`.
2. Replace each station's `sources` with 1–2 playlist links of single songs, each at most 10 minutes long. Change the names, colors and icons as you like.
3. Copy it into the data volume, which is mounted at `/repo/bot/data` inside the container:

   ```sh
   docker compose cp stations.json bot:/repo/bot/data/stations.json
   ```

   Run this again after each change to the file.
4. Point the bot at the file, and apply it with `docker compose up -d`.

   ```sh
   RADIO_STATIONS_FILE=/repo/bot/data/stations.json
   ```

When `RADIO_STATIONS_FILE` is set, the bot refuses to start if the file is missing or invalid. Without it, the radio is off.

### YouTube cookies

Sometimes YouTube asks the server to confirm it is not a bot, and the music server then pauses YouTube lookups for 15 minutes. Age-restricted videos are refused too. Giving `yt-dlp` the cookies of a signed-in account usually fixes both.

1. **Use a throwaway Google account**, not your own. Heavy use can get the account flagged or suspended.
2. In a private browser window, sign in to that account and open youtube.com. Export the cookies in Netscape format with a browser extension such as "Get cookies.txt LOCALLY". **Then close the private window** at once: browsing on makes YouTube rotate the cookies you just exported.
3. Save the file as `cookies/cookies.txt` next to `docker-compose.yml`, readable by the container (`chmod 644 cookies/cookies.txt`). Then add to `.env`:

   ```sh
   MUSIC_YTDLP_COOKIES=/cookies/cookies.txt
   ```

4. Run `docker compose up -d`.

The `cookies` directory is mounted read-only. Each `yt-dlp` call works on a temporary copy, so to replace the cookies you only overwrite the file; no restart is needed. At startup the music server logs how many cookies it found and how many days the login cookies have left, never their content. If the file cannot be read, it logs a warning and carries on without cookies.

Some accounts are in a YouTube experiment that withholds audio-only formats from signed-in requests. The music server then takes a video format of 480p or lower and extracts the audio, with slightly lower quality and more traffic.

## Settings in the web console

Settings that change while dcdj runs are made in the web console and stored in the database. Tokens and secrets never appear there.

| Level | Who can change it | What it covers |
|---|---|---|
| Personal | Each user, for themselves | Theme, language, full-screen background effects, home page sections |
| Server | Members with the **Manage Server** permission | DJ role, autoplay, server volume, idle timeout, loudness normalization, requester charts |
| Owner | Users in `OWNER_IDS` | Queue, song and playlist limits; default volume and idle timeout; every server the bot is in, with force stop and leave |

[Using dcdj](../usage.md) explains what each server setting does.
