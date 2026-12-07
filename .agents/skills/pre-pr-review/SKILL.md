---
name: pre-pr-review
description: >-
  Run the dcdj pre-PR verification and code review gate after finishing a feature or fix.
  Verifies git hygiene, runs CI-aligned checks for all touched packages (including outtrue
  design-system lint and Playwright E2E), audits dcdj invariants (gRPC contract, i18n, CSP,
  security, DESIGN.md), and produces a structured READY / CHANGES REQUIRED verdict before
  opening a PR.
---

# dcdj Pre-PR Review Gate

Run this workflow after completing implementation and **before** committing, pushing, or opening a PR.

## 1. Inspect diff & branch hygiene

1. Run `git status` and review the full diff against `main` (`git diff main` for uncommitted work, or `git diff main...HEAD` if committed).
2. Confirm:
   - You are **not** on `main`.
   - Every changed line traces directly to the task (no unrelated refactors, formatting churn, or stray debug logs).
   - No secrets, tokens, `.env` values, or temporary artifacts are staged or tracked.
   - No `CLAUDE.md` / `AGENTS.md` drift or unintended lockfile/config edits.

## 2. Run CI-aligned verification

Match `.github/workflows/ci.yml` for every package touched by the diff:

- **`music-server/` or `proto/` touched**:
  ```sh
  cd music-server; cargo clippy --all-targets -- -D warnings; cargo test --all-targets
  ```
- **`bot/` or `proto/` touched**:
  ```sh
  cd bot; npm run typecheck; npm run lint; npm test
  ```
- **`web/` touched**:
  ```sh
  cd web; npm run typecheck; npm run lint; npm test; npm run build
  ```
  - `npm run lint` runs Oxlint + `outtrue` design-system rules against `web/lint/design-system-baseline.json`.
  - If your changes fixed existing baseline violations and Oxlint asks to lower the count, run `npm run lint:baseline` in `web/`. Never raise baseline counts to hide new violations.
- **Dependencies changed (`package-lock.json` touched)**:
  ```sh
  npm audit --omit=dev --audit-level=high
  ```
  (Also enforced automatically by GitHub CI on every `bot` / `web` run.)
- **Playwright E2E (on-demand locally; always enforced by GitHub CI when `web/` or `bot/` changes)**:
  Run locally when changing routing, CSP, `theme-init.js`, auth/SSE plumbing, or core cross-page playback flows:
  ```sh
  cd web; npm run build; npm run test:e2e
  ```
  (Set `PW_CHANNEL=msedge` to reuse an installed Edge instead of downloading Chromium.)

Record the exact command and pass/fail result for each check run (and note why any package was skipped).

## 3. Code review checklist (dcdj invariants)

Inspect the diff critically against each applicable category:

### Correctness & edge cases
- Are error paths, empty/loading states, race conditions, and cancellation/cleanup handled cleanly?
- Does a bug fix include a regression test? Does new logic/validation include unit tests for edge cases?
- Are there any subtle regressions in existing behavior?

### gRPC contract (`proto/music.proto`)
- If `proto/music.proto` changed, are `music-server` handlers, `bot` gRPC client, and `bot` contract tests all updated in lockstep?

### i18n (`bot` & `web`)
- Is every new or modified user-facing string present in **both** `en` and `zh-TW` with matching keys and interpolation placeholders?

### Security & CSP
- **CSP**: No inline scripts, inline styles, or external asset URLs that violate `script-src 'self'`.
- **Covers**: All track cover images go through `/api/cover` (never direct external URLs in browser code).
- **Web API (`bot/src/web/`)**: Mutating endpoints enforce strict input validation (reject unknown fields and wrong types without coercion), `Origin` checks, rate limits, and voice-channel / DJ / owner permission checks.
- **Privacy**: No tokens, cookies, auth codes, or sensitive query parameters in logs or API responses.

### Design system (`web/`)
- Changes align with `web/DESIGN.md` (design tokens from `src/styles/tokens.css`, React Aria primitives from `src/ui/`, keyboard navigation/focus visibility, `prefers-reduced-motion`).
- No unnecessary `oxlint-disable` comments or baseline inflation.

### Documentation sync
- If adding, removing, or substantially changing a feature, architectural boundary, or design-system rule, verify the relevant doc is updated (`docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/features/*.md`, `web/DESIGN.md`, `AGENTS.md` index, or the user docs: `docs/usage.md`, `docs/self-hosting/*.md`, both READMEs).
- Keep docs concise: document architecture, invariants, and design rationale rather than duplicating field-by-field API/DB schemas.

## 4. Output structured verdict

Report the review result in this format:

```markdown
## Pre-PR Review Result

### Verification
- `music-server`: PASS / FAIL / SKIPPED (reason)
- `bot`: PASS / FAIL / SKIPPED (reason)
- `web`: PASS / FAIL / SKIPPED (reason)
- `web E2E`: PASS / FAIL / SKIPPED (reason)

### Blocking issues
- (List file:line, issue, and required fix — or "None")

### Non-blocking suggestions
- (Optional improvements — or "None")

### Verdict
**READY FOR PR** or **CHANGES REQUIRED**
```

- If **CHANGES REQUIRED**: fix blocking issues and re-run affected checks before asking to open a PR.
- If **READY FOR PR**: present the summary and wait for user confirmation before committing, pushing, or running `gh pr create` (using `--body-file` on Windows/PowerShell). Never merge into `main`.
