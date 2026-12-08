# Contributing to dcdj

Thanks for your interest. dcdj is a hobby project with one maintainer, so reviews can take a while. Small, focused pull requests get merged fastest.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately as described in [SECURITY.md](SECURITY.md), never in a public issue.

## Before you start

- **Bugs:** open an issue with the bug report template first, unless the fix is a few lines.
- **Features:** open a feature request and wait for a reply before writing code. Check [`docs/ROADMAP.md`](docs/ROADMAP.md) first to see what already exists and what is planned.
- **Docs and typos:** send a pull request directly.

## Repository layout

| Path | What it is |
|---|---|
| `music-server/` | Rust (`tonic`, Songbird, `yt-dlp`). Stateless audio engine that holds the queues and Discord voice connections in memory. |
| `bot/` | Node 22+ and TypeScript (`discord.js`, Fastify, `better-sqlite3`). Discord gateway, web console API and SQLite storage. |
| `web/` | React 19, Vite, Tailwind 4 and React Aria. The web console, served by `bot`. |
| `proto/music.proto` | The gRPC contract between `bot` and `music-server`. |

Architecture notes and feature specs are in [`docs/`](docs/). Read [`web/DESIGN.md`](web/DESIGN.md) before changing anything under `web/`. Some of these documents are written in Traditional Chinese.

## Development setup

You need Rust (stable), Node 22.12 or newer, `yt-dlp`, `ffmpeg` and `deno` (`yt-dlp` uses it for YouTube).

```sh
cp .env.example .env
```

Then fill in `DISCORD_TOKEN`, and uncomment `MUSIC_AUTH_TOKEN` and set it to any long random string (`openssl rand -hex 32`): outside Docker it is not created for you. To log in to the web console through `npm run dev` in `web/`, also set `PUBLIC_URL=http://localhost:5173`.

Run the two services in separate terminals:

```sh
# music-server reads its settings from the process environment only
set -a; . ./.env; set +a
cd music-server && cargo run
```

On Windows, `./scripts/dev-server.ps1` does the same.

```sh
cd bot && npm ci && npm run dev
```

### Web console without Discord

You can work on the web console without a Discord bot or a music server. `bot` ships a fake backend that signs you in automatically and simulates playback in memory:

```sh
cd bot && npm ci && npm run dev:fake   # fake backend on :3235
cd web && npm ci && npm run dev        # http://localhost:5173, proxied to the fake backend
```

The fake backend has development-only switches:

- `GET /dev/voice?mode=same|idle|other|none` sets whether you are in the bot's voice channel, to see how permissions change.
- `GET /dev/perms?manage=0|1&role=0|1&others=N` sets whether the dev user has **Manage Server** and the DJ role, and how many other people are in the channel, to try the DJ role and the settings page.
- `FAKE_OWNER=0` starts it with the dev user not being an owner, so the owner page is hidden. [`bot/src/fakeMain.ts`](bot/src/fakeMain.ts) lists the other `FAKE_*` variables.

The web end-to-end tests run against this fake backend, with the real Content Security Policy.

## Checks

CI runs these for every package your pull request touches. Run them locally first:

```sh
# music-server
cd music-server && cargo clippy --all-targets -- -D warnings && cargo test --all-targets

# bot
cd bot && npm run typecheck && npm run lint && npm test

# web
cd web && npm run typecheck && npm run lint && npm test && npm run build

# web end-to-end tests (against the fake backend, with the real CSP; needs `npm run build` first)
cd web && npx playwright install chromium && npm run test:e2e
```

## Rules the code relies on

- **gRPC contract:** a change to `proto/music.proto` must update `music-server` and `bot` in the same pull request. `bot` has tests that check the two agree.
- **Two languages:** `bot` and `web` support English and Traditional Chinese (`zh-TW`). Add every new user-facing string in both. If you can't write Chinese, add the English text to both locales and say so in the pull request.
- **Content Security Policy:** the web console runs with `script-src 'self'`. No inline scripts or inline styles.
- **Cover images:** load them through `/api/cover`, never from an external URL in the browser.
- **Secrets:** tokens live only in `.env`. They must never reach logs, API responses or committed files.
- **Web API:** endpoints that change state keep their input validation and `Origin` checks.

## Pull requests

- Branch from `main` and keep one change per pull request.
- Write commit messages and pull request titles as [Conventional Commits](https://www.conventionalcommits.org/), for example `fix(bot): ...` or `feat(web): ...`.
- Add or update tests for behavior changes.
- Update the docs when you change behavior, configuration or commands.
- Fill in the pull request template.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
