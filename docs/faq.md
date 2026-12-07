# FAQ

## Is there a public dcdj bot I can invite?

No. dcdj is source only: you run your own instance, with your own Discord application. Start with [Set up the Discord application](getting-started/discord-setup.md).

## Which sites can it play from?

dcdj plays through [`yt-dlp`](https://github.com/yt-dlp/yt-dlp), so it takes links from the sites `yt-dlp` supports, and search terms. Live streams are not supported. Direct links to audio files are off by default, for security; see [Music server settings](self-hosting/configuration.md#music-server) to turn them on.

## Can it play Spotify?

Not directly: Spotify cannot be streamed by third parties. With [Spotify links](self-hosting/configuration.md#spotify-links) turned on, dcdj reads the songs of a Spotify link and plays a matching song for each one. The match is occasionally a different version.

## Songs fail with "confirm you're not a bot". What can I do?

Some sites limit requests from servers, and data-center IP addresses are hit much more often than home connections. Run dcdj at home if you can, and try [YouTube cookies](self-hosting/configuration.md#youtube-cookies). Keeping `yt-dlp` up to date helps too; dcdj updates it every day.

## Why are there two services?

The **music-server** (Rust) does the audio: voice connections, including Discord's end-to-end encryption (DAVE), streaming and the queues. The **bot** (TypeScript) talks to Discord, serves the web console and keeps the data.

Keeping them apart means that restarting or upgrading the bot doesn't stop the music, and the audio path stays small and fast. If the music server restarts, the bot restores the queues. See [What survives a restart](self-hosting/operations.md#what-survives-a-restart).

## How many servers can one instance handle?

dcdj is built for a handful of servers, such as your own and your friends'. All playback goes through one music server, and the bot does not shard, so it is not meant for hundreds of servers.

## Can I run it without Docker?

Yes, from source: see the development setup in [CONTRIBUTING.md](../CONTRIBUTING.md#development-setup). You then install `yt-dlp`, `ffmpeg` and `deno` yourself, and keep them up to date. For a long-running instance, Docker is less work.

## Do I need the web console?

No. The slash commands work on their own, and the console stays off until you configure it. Without it, you lose the features that only live there: playlists, liked songs, lyrics, charts, the radio, the quiz and the settings pages.

The console does not have to be public either. You can [keep it on the host itself](self-hosting/web-console-access.md#option-a-only-on-the-host-itself).

## What does dcdj store about users?

In its SQLite database, the bot keeps the Discord user IDs of people who use it, linked to:

- their preferences
- playlists and liked songs
- songs requested, for the history and charts
- music quiz scores

It does not store Discord tokens. The web console asks Discord only for the user's identity, and revokes Discord's access token right after login.

As the person running the instance, you are responsible for this data. [Back up](self-hosting/operations.md#back-up-the-database) and delete it as you would any other.

## Can I change the bot's name and avatar?

Yes, in the [Developer Portal](https://discord.com/developers/applications), on the **General Information** and **Bot** pages. dcdj does not set them.

## Which languages does it support?

English and Traditional Chinese, in Discord and in the web console. Every other language gets English. Adding a language means translating `bot/src/messages.ts` and the files in `web/src/i18n/`; open an issue first.
