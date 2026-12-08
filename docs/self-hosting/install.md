# Install dcdj

This guide runs dcdj with Docker Compose, using the published images: on Linux, or on Windows or macOS with Docker Desktop. It takes about ten minutes.

## What you need

- A Linux machine that stays on: a home server, a NAS or a Raspberry Pi 4/5. The images are built for `amd64` and `arm64`. A cloud server (VPS) works too, but some audio sites refuse data-center IP addresses, so songs may not play from one. See the [FAQ](../faq.md#songs-fail-with-confirm-youre-not-a-bot-what-can-i-do).
- [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin on Linux, or [Docker Desktop](https://docs.docker.com/desktop/) on Windows and macOS (see [below](#windows-and-macos-docker-desktop)). `docker compose version` should print a version.
- A Discord application with a bot token. See [Set up the Discord application](../getting-started/discord-setup.md).

dcdj only makes outgoing connections, to Discord and to the sites it plays audio from. You don't need to open any inbound port, unless you expose the web console yourself.

### Resources

dcdj is light. On a home server it uses, while idle:

| | Memory | CPU |
|---|---|---|
| bot | about 125 MB | almost none |
| music-server | about 175 MB | almost none; a little per voice channel while playing |

Plan for **1 GB of RAM** and **1 CPU core** for a handful of servers, and about **2 GB of disk** for the images. Each song is downloaded while it plays, and audio goes out to Discord at 128 kbps: about 60 MB per hour of playback per voice channel.

### Windows and macOS (Docker Desktop)

dcdj runs the same way under Docker Desktop, with a few differences from a Linux server:

- On Windows, Docker Desktop needs the WSL 2 backend, which is the default. Run the commands below in PowerShell.
- In Docker Desktop's **Settings > General**, turn on **Start Docker Desktop when you sign in to your computer**. dcdj then starts again after a reboot, once you sign in.
- dcdj goes offline while the computer sleeps or nobody is signed in. That is fine for trying dcdj out or for a desktop that stays on at home; for a bot that is always on, a Linux machine is a better fit.

## 1. Get the files

dcdj needs only two files: `docker-compose.yml`, and `.env` for your settings, which starts as a copy of `.env.example`.

**Linux / macOS**

```sh
mkdir dcdj && cd dcdj
curl -fsSLO https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/.env.example -o .env
```

**Windows (PowerShell)**

```powershell
mkdir dcdj; cd dcdj
curl.exe -fsSLO https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/docker-compose.yml
curl.exe -fsSL https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/.env.example -o .env
```

Or clone the repository instead, which also lets `git pull` update `docker-compose.yml` later. This works on every platform:

```sh
git clone https://github.com/CHENMENG-HAN/dcdj.git
cd dcdj
cp .env.example .env
```

## 2. Fill in `.env`

Open `.env` in a text editor (`nano .env` on Linux and macOS, `notepad .env` on Windows) and fill in the one required value:

```sh
DISCORD_TOKEN=your-bot-token
```

Everything else is optional. See [Configuration](configuration.md). The password the two dcdj services share (`MUSIC_AUTH_TOKEN`) is created for you on the first start.

## 3. Start dcdj

```sh
docker compose up -d
```

This downloads the two images and starts them in the background. dcdj keeps its database in a Docker volume named `dcdj_data`, so there is no directory to set up.

- **music-server** plays the audio. Its gRPC port is reachable only by the bot, inside the Compose network.
- **bot** connects to Discord. It also serves the web console on `127.0.0.1:3235` when the console is enabled.

Both restart on their own after a crash, and after a reboot as long as Docker itself starts at boot (`sudo systemctl enable docker` on most distributions).

Check that everything is healthy:

```sh
docker compose ps
docker compose run --rm bot check-config
```

`check-config` checks your settings, confirms that Discord accepts the token, checks that the bot can reach the music server, and plays a test song through the music server to see that audio sites answer this host. It should end with `All checks passed.` A `[warn]` line is fine (for example, the radio being off without a stations file); fix every `[FAIL]` line. If the test song warns, see [the FAQ](../faq.md#songs-fail-with-confirm-youre-not-a-bot-what-can-i-do).

## 4. Try it

1. Invite the bot to your server, if you haven't yet (see [step 3 of the Discord setup](../getting-started/discord-setup.md#3-invite-the-bot-to-your-server)).
2. Join a voice channel.
3. Run `/play` with a link or a search term.

See [Using dcdj](../usage.md) for every command.

## Next steps

- [Expose the web console](web-console-access.md) to control playback from a browser.
- [Configuration](configuration.md): owners, Spotify links, the radio and YouTube cookies.
- [Operations](operations.md): upgrades, backups, logs and troubleshooting.

## Pin a version

`docker compose up -d` runs the `latest` release. To upgrade only when you choose to, set a version in `.env`:

```sh
DCDJ_VERSION=0.1.0
```

The available versions are on the [releases page](https://github.com/CHENMENG-HAN/dcdj/releases). See [Upgrade](operations.md#upgrade).

## Build from source

To run your own changes, build the images from the checkout instead of downloading them:

```sh
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

After a `git pull`, run the same command again. The first build compiles the Rust music server and takes several minutes.

To run dcdj without Docker, for development, see [CONTRIBUTING.md](../../CONTRIBUTING.md#development-setup).
