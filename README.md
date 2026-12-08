<h1 align="center">
  <img src="docs/assets/icon.png" alt="dcdj" width="128">
</h1>

<h3 align="center">Listen together. Guess together.</h3>

<p align="center">
  A self-hosted Discord music bot with an immersive web player (full-screen synced lyrics)<br>
  and a music quiz for the whole voice channel.
</p>

<p align="center">
  <a href="https://github.com/CHENMENG-HAN/dcdj/actions/workflows/ci.yml"><img src="https://github.com/CHENMENG-HAN/dcdj/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/CHENMENG-HAN/dcdj/releases"><img src="https://img.shields.io/github/v/release/CHENMENG-HAN/dcdj?sort=semver" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
</p>

<p align="center"><b>English</b> | <a href="README.zh-TW.md">繁體中文</a></p>

<p align="center">
  <img src="docs/assets/demo.gif" alt="The full-screen player scrolling synced lyrics, then a round of the music quiz" width="720">
</p>

## Features

- **Immersive full-screen player** with synced lyrics, cover art and background styles you can tune.
- **Music quiz party** for the whole voice channel: guess the title or the artist, from a playlist, a radio station or the server's favorites.
- **A live, shared queue** in Discord and in the browser: search, drag to reorder, and everyone sees each change at once.
- **Playlists, liked songs and radio stations** that follow you across servers, plus history and charts per server.
- **Easy to run**: one Docker Compose file, queues that survive restarts, English and Traditional Chinese, optional Spotify links. [Everything it does](docs/usage.md).

<table>
  <tr>
    <td>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/home-dark.png">
        <img src="docs/assets/home-light.png" alt="The home page of the web console">
      </picture>
    </td>
    <td><img src="docs/assets/queue.png" alt="The queue page of the web console"></td>
  </tr>
</table>

## Quick start

You need:

- A machine that stays on, with [Docker](docs/self-hosting/install.md#what-you-need): a home server, a NAS, a Raspberry Pi 4/5 or a desktop with Docker Desktop.
- A Discord bot token. [Create a bot in the Discord Developer Portal and copy its token](docs/getting-started/discord-setup.md) (about 5 minutes).

> [!TIP]
> dcdj runs best at home. Some audio sites refuse data-center IP addresses, so songs may not play from a cloud server. See the [FAQ](docs/faq.md#songs-fail-with-confirm-youre-not-a-bot-what-can-i-do).

### 1. Get the bot playing (about 10 minutes)

Download the two files dcdj needs and open `.env`:

**Linux / macOS**

```sh
mkdir dcdj && cd dcdj
curl -fsSLO https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/.env.example -o .env
nano .env
```

**Windows (PowerShell)**

```powershell
mkdir dcdj; cd dcdj
curl.exe -fsSLO https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/docker-compose.yml
curl.exe -fsSL https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/.env.example -o .env
notepad .env
```

Paste your bot token after `DISCORD_TOKEN=` and save. You get the token on your application's **Bot** page in the [Developer Portal](https://discord.com/developers/applications), with **Reset Token**. That is the only setting you need. Then start dcdj and check it, with the same commands on every platform:

```sh
docker compose up -d
docker compose run --rm bot check-config
```

`check-config` should end with `All checks passed.` Now [invite the bot](docs/getting-started/discord-setup.md#3-invite-the-bot-to-your-server), join a voice channel and run `/play` with a song name or a link.

Stuck, or want the details (installing Docker, starting on boot, pinning a version, building from source)? See the [full install guide](docs/self-hosting/install.md).

### 2. Open the web console (5 more minutes)

1. In the [Developer Portal](https://discord.com/developers/applications), open your application's **OAuth2** page. Add the redirect `http://localhost:3235/auth/callback`, then click **Reset Secret** and copy the client secret.
2. Paste it into `.env` after `DISCORD_CLIENT_SECRET=`, and run `docker compose up -d` again.
3. Open <http://localhost:3235> on the machine running dcdj and log in with Discord.

Running dcdj on another machine? Forward the port with `ssh -L 3235:localhost:3235 you@that-machine`, then open the same address. To let friends use the console from their phones, [put it behind HTTPS](docs/self-hosting/web-console-access.md) with Caddy or a Cloudflare Tunnel.

## Documentation

| | |
|---|---|
| [Install](docs/self-hosting/install.md) | The full walkthrough, pinning a version, building from source |
| [Using dcdj](docs/usage.md) | Slash commands, the web console, the quiz, DJ role, autoplay, saved queues |
| [Configuration](docs/self-hosting/configuration.md) | Every setting, Spotify links, the radio, YouTube cookies |
| [Operations](docs/self-hosting/operations.md) | Upgrades, backups, logs, troubleshooting, uninstalling |
| [FAQ](docs/faq.md) | Supported sites, Spotify, "confirm you're not a bot", what is stored about users |
| [All docs](docs/README.md) | Including architecture and feature specs (in Traditional Chinese) |

## How it works

Two services: a TypeScript bot (discord.js, Fastify, SQLite) that talks to Discord and serves the web console, and a Rust audio engine (Songbird, yt-dlp) that holds the voice connections, with Discord's DAVE end-to-end encryption. Restarting the bot doesn't stop the music. See [ARCHITECTURE.md](docs/ARCHITECTURE.md) (in Traditional Chinese) and the [roadmap](docs/ROADMAP.md).

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; it covers the development setup, including a fake backend for working on the web console without Discord. Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Disclaimer

dcdj is source only: there is no public instance and no invite link, so you run your own. It is an independent project, not affiliated with, endorsed by or sponsored by Discord or any site it can play audio from.

You are responsible for how you use your instance. That includes following Discord's terms, the terms of the sites you play audio from, and the copyright rules that apply to you.

## License

[MIT](LICENSE)
