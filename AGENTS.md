# dcdj

Single source of instructions for AI coding agents working in this repository (`CLAUDE.md` imports this file).

- **Language**: Reply in the user's language. Keep code comments, commit messages, and PR titles in English.
- **Commits**: Use Conventional Commits (`feat(web): ...`, `fix(bot): ...`, `chore: ...`).

## Repository map

- `music-server/` — Rust (`tonic` + `Songbird` + `yt-dlp`). Stateless audio/voice engine holding in-memory queues and Discord voice connections.
- `bot/` — Node 22+ / TypeScript (`discord.js` + `Fastify` + `better-sqlite3`). Discord gateway, embedded web API backend, and SQLite persistence.
- `web/` — React 19 / Vite 8 / TypeScript / Tailwind 4 / React Aria / Motion. Web console served by `bot`.
- `proto/music.proto` — Shared gRPC contract between `bot` and `music-server`.

## Documentation map (read on demand)

Code is the source of truth for detailed API/DB schemas; docs capture architecture, invariants, and cross-service rules:

- `docs/ROADMAP.md` — Product scope, current features, and planned work (read before planning features).
- `docs/ARCHITECTURE.md` — Service topology, gRPC/HTTP/SSE overview, SQLite groups, and core rules.
- `docs/features/` — Focused subsystem specs (`lyrics.md`, `playlists-and-favorites.md`, `room-presence.md`, `charts-and-history.md`, `radio.md`); read the relevant file when touching that feature.
- `docs/usage.md`, `docs/getting-started/`, `docs/self-hosting/` — English user and self-hosting docs (index: `docs/README.md`); update them when commands, settings, or deployment change. `README.md` and `README.zh-TW.md` stay in sync.
- `web/DESIGN.md` — Pure frontend design system (tokens, layout, components, shortcuts, a11y); required reading before changing anything under `web/`.

## Core invariants

- **gRPC contract**: Keep `proto/music.proto`, `music-server`, and `bot` in sync. `bot` unit tests enforce contract alignment.
- **i18n**: Both `bot` and `web` support `en` and `zh-TW`. Any new user-facing copy must be added in both locales.
- **Security & CSP**:
  - Strict CSP (`script-src 'self'`); never introduce inline scripts or inline styles.
  - All track cover images must go through `/api/cover` (never load external cover URLs directly in the browser).
  - Secrets live only in `.env` and the gitignored `cookies/` directory (YouTube cookies for yt-dlp), and must never appear in API responses, logs, or committed files.
  - Mutating web API endpoints must preserve strict input validation and `Origin` checks.

## Git & PR workflow

- **Branches**: Never commit to `main` directly; work on a feature branch and open a pull request.
- **Pre-PR gate**: After implementation:
  1. Run verification for every affected package.
  2. Run the `pre-pr-review` skill (`.agents/skills/pre-pr-review/SKILL.md`) before opening a PR.
  3. Open a PR only after checks pass. Agents: do not commit, push, or open a PR unless the user asks.
- **Never merge** a PR or merge into `main` locally unless explicitly instructed.

## Verification commands

Run every check for packages touched by your changes (each line works in bash and PowerShell):

```sh
# music-server (Rust)
cd music-server; cargo clippy --all-targets -- -D warnings; cargo test --all-targets

# bot (TypeScript)
cd bot; npm run typecheck; npm run lint; npm test; npm audit --omit=dev --audit-level=high

# web (TypeScript / React; lint includes outtrue design-system rules + baseline)
cd web; npm run typecheck; npm run lint; npm test; npm run build; npm audit --omit=dev --audit-level=high

# web E2E (runs against bot's fake backend with real CSP; needs `npm run build` in web first)
cd web; npm run test:e2e
```

To reuse an installed Edge instead of downloading Chromium, set `PW_CHANNEL=msedge` before `npm run test:e2e`.

## Frontend dev preview (on demand)

Only start dev servers when actively previewing frontend changes or when asked by the user:

- **Default ports** (`3235` / `5173`):
  - Backend: `npm --prefix bot run dev:fake`
  - Frontend: `npm --prefix web run dev` (`http://localhost:5173`)
- **Alternate ports** (if `3235` / `5173` are already in use):
  - Backend: set `FAKE_PORT=3236` and `FAKE_PUBLIC_URL=http://localhost:5175`, then `npm --prefix bot run dev:fake`
  - Frontend: set `VITE_BACKEND=http://127.0.0.1:3236`, then `npm --prefix web run dev -- --port 5175 --strictPort` (`http://localhost:5175`)

## Engineering discipline

- **Clarify before coding**: Surface assumptions and tradeoffs early; if requirements are ambiguous, ask instead of guessing.
- **Keep it simple**: Write the minimum code that solves the problem—no speculative abstractions, flags, or unrequested features.
- **Surgical edits**: Touch only what the task requires; do not reformat or refactor unrelated code, and only clean up dead code introduced by your own changes.
- **Verify against clear criteria**: Define concrete success criteria (repro test for bugs, edge-case tests for validation) and run checks before reporting done.
- **Follow existing conventions**: Match surrounding code style, patterns, and design tokens (`web/DESIGN.md`) rather than inventing parallel ones.
