# Operations

Day-to-day running of a dcdj instance. Run the commands in the directory that holds `docker-compose.yml`.

## Everyday commands

```sh
docker compose ps                  # status and health
docker compose logs -f             # follow the logs of both services (JSON lines)
docker compose logs -f bot         # only the bot
docker compose restart bot         # restart one service
docker compose down                # stop everything
docker compose up -d               # start again, or apply changes to .env
```

## Upgrade

With the default `latest` version:

```sh
docker compose pull
docker compose up -d
```

If the release notes say `docker-compose.yml` changed, download it again first (`curl -fsSLO https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/docker-compose.yml`), or run `git pull` if you cloned the repository.

With a pinned `DCDJ_VERSION`, change the version in `.env` first. Read the [release notes](https://github.com/CHENMENG-HAN/dcdj/releases) before upgrading: they call out changes you need to make to your configuration.

The database is migrated automatically when the new bot starts. [Back it up](#back-up-the-database) first, so you can go back to the older version if you need to.

If you build from source, run `git pull`, then `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.

## Back up the database

Everything dcdj keeps is in the `dcdj_data` Docker volume, mounted at `/repo/bot/data` in the bot container: the SQLite database with the server settings, playlists, liked songs, play history, charts, saved queues and the lyrics cache, and the web console's session secret. Your radio stations file is there too, if you followed [the radio setup](configuration.md#radio).

The database uses WAL mode, so the files `dcdj.sqlite-wal` and `dcdj.sqlite-shm` sit next to it. Stop the bot first, so the copy is consistent:

```sh
docker compose stop bot
docker compose cp bot:/repo/bot/data ./backup-$(date +%F)
docker compose start bot
```

To restore, stop the bot, copy the files back as the bot's own user (so it can write to them), and start it again:

```sh
docker compose stop bot
docker compose run --rm --no-deps -v ./backup-2026-01-31:/backup:ro bot cp -R /backup/. /repo/bot/data/
docker compose start bot
```

### Use a host directory instead

To keep the data in a directory you can see on the host, replace `data:/repo/bot/data` in `docker-compose.yml` with a bind mount such as `./data:/repo/bot/data`. The container runs as uid 1000, so the directory must belong to that user: `mkdir -p data && sudo chown 1000:1000 data`. Remember that `git pull` then conflicts with your change to `docker-compose.yml`.

### Moving from an older `./data` directory

Releases before named volumes kept the data in `./data` next to `docker-compose.yml`. After upgrading, copy it into the volume once, then start dcdj:

```sh
docker compose run --rm --no-deps -v ./data:/old:ro bot cp -R /old/. /repo/bot/data/
docker compose up -d
```

Keep `./data` until you have checked that your playlists and history are there, then delete it (`sudo rm -r data`). If `.env` set `MUSIC_AUTH_TOKEN` or `SESSION_SECRET`, they keep working; you can also delete them to use generated ones.

## Keep `yt-dlp` working

dcdj uses [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) to find and stream audio. Sites change often, and an old `yt-dlp` stops working.

- Each image ships a tested `yt-dlp` version.
- The music server runs `yt-dlp -U` at startup and then every 24 hours (`MUSIC_YTDLP_UPDATE_HOURS`, `0` turns it off).
- Recreating the container goes back to the image's version, which then updates itself again.

If songs suddenly start failing, look for `yt-dlp stderr` in the music server's logs, then upgrade to a newer dcdj release. For YouTube's "confirm you're not a bot" check, see [YouTube cookies](configuration.md#youtube-cookies).

## What survives a restart

The music server keeps the queues and voice connections in memory. The bot saves a snapshot of each server's queue in the database, so playback can come back:

- **The bot restarts:** the music server keeps playing. The bot reconnects to it, and nothing is lost.
- **The music server restarts:** the queues are lost. If a snapshot is less than 2 minutes old and people are still in the voice channel, the bot rejoins and restores the queue by itself. Otherwise anyone can restore it with `/resume` or the restore card in the web console, within 24 hours.
- **The bot leaves because nobody is listening:** the queue is kept and can be restored the same way.
- `/stop`, or a queue that plays to the end, deletes the snapshot.

The web console reconnects by itself after a bot restart.

## Running on a home PC

dcdj can run on a Windows or macOS desktop with Docker Desktop:

- Turn on **Start Docker Desktop when you sign in** (Docker Desktop → Settings → General). Docker Desktop starts only after a user signs in, so the computer must sign in automatically, or stay signed in.
- Turn off sleep in the power settings. The screen may turn off.
- After an operating system update restarts the computer, it has to get back to a signed-in desktop before Docker, and then dcdj, start again.

## Troubleshooting

| Problem | What to check |
|---|---|
| The bot exits right after starting | The start of the bot's log lists every configuration problem under `Invalid configuration`. Or run `docker compose run --rm bot check-config`. |
| `cannot open database` at startup | With a host directory instead of the volume, it must be writable by uid 1000: `sudo chown 1000:1000 data`. |
| The slash commands don't show up | Global commands can take a while after the first start. Reload Discord (Ctrl+R). With `COMMAND_SCOPE=guild`, they appear only in `DEV_GUILD_ID`. |
| The bot cannot join the voice channel | The music server may have just restarted. The bot leaves and joins again by itself; if it still fails, look for `join failed` in the bot's log. |
| No Now Playing message | The bot is missing **Send Messages** or **Embed Links** in that text channel. Invite it again with the link in [Discord setup](../getting-started/discord-setup.md#3-invite-the-bot-to-your-server) to update its permissions. |
| A song is skipped as unplayable | `yt-dlp` failed twice. Look for `yt-dlp stderr` in the music server's log. Common causes are an outdated `yt-dlp`, or an age- or region-restricted video. |
| Songs take long to start | 2–4 seconds is normal. If it is around 9 seconds, check that `MUSIC_YTDLP_EXTRA_ARGS` has not replaced the default `yt-dlp` arguments. |
| The console says "Opened in another tab or device" | Each user can have 6 live connections at once; opening another closes the oldest. Reload the tab to take it back. |
| Port 3235 is already in use | Another program on the host uses it, and the bot container cannot start. Find it with `sudo ss -ltnp 'sport = :3235'`. |

If you are stuck, open an issue with the bug report template. Remove tokens and IDs from logs before posting them.

## Uninstall

1. Stop and remove the containers, their volumes (the database and the generated secrets) and the downloaded images. [Back up](#back-up-the-database) first if you might come back.

   ```sh
   docker compose down --volumes --rmi all
   ```

2. Delete the directory with `docker-compose.yml`. This also deletes `.env` (your tokens).
3. Remove the bot from your servers (Server Settings → Integrations), or delete the application in the [Developer Portal](https://discord.com/developers/applications). Deleting it also makes the bot token useless.
4. If you set up a reverse proxy or a tunnel for the web console, remove that too.

## Known limitations

- One music server per instance. There is no sharding yet, so dcdj suits a handful of servers, not hundreds.
- Live streams are not supported.
- Spotify links play a matching song found by search, which can occasionally be a different version.
- The web console runs inside the bot process: restarting the bot briefly disconnects it (it reconnects by itself).
- Each change sends the full player state to the web console (about 100 KB for a 500-song queue).
