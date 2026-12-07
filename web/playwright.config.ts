import { defineConfig } from '@playwright/test'
import { STORAGE_STATE } from './e2e/helpers.ts'

/**
 * End-to-end tests of the whole console in a real browser (smoke.spec.ts: the full journey; a11y.spec.ts: axe;
 * layout.spec.ts: responsive and reduced motion; theme, covers, reorder): the built frontend is served by the bot's
 * web server running on in-memory fakes (no Discord, no music server), so the flow from login
 * to playback controls is exercised exactly as users will see it, including the real CSP.
 *
 * Every worker starts its own fake backend (e2e/fixtures.ts, port 8100 + the worker's parallel index) and points
 * `baseURL` at it, so the voice mode, queues, playback and rate limits are never shared between workers. Within one
 * worker tests run one after another against that backend, and every spec resets it in a beforeEach, so tests are
 * independent and can run in any order on any worker (hence fullyParallel).
 *
 * Auth: the session is a stateless signed cookie, all fake backends sign with the same secret, and cookies ignore
 * ports, so the one session saved by auth.setup.ts is valid on every worker's backend.
 *
 * Build first (`npm run build`). Locally you can reuse an installed browser instead of
 * downloading one:  PW_CHANNEL=msedge npm run test:e2e   (or chrome)
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000, // one test walks the whole flow; a cold browser start alone can take seconds
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: Number(process.env.PW_WORKERS) || 3,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  projects: [
    // Signs in once and saves the session for the "app" project.
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    // The smoke test starts signed out: it covers the login itself.
    { name: 'smoke', testMatch: /smoke\.spec\.ts/ },
    // Every other spec starts from the saved session. New *.spec.ts files are picked up automatically.
    { name: 'app', testMatch: /\.spec\.ts$/, testIgnore: /smoke\.spec\.ts/, dependencies: ['setup'], use: { storageState: STORAGE_STATE } },
  ],
  // The specs read the Traditional Chinese strings; locale.spec.ts overrides this to check English.
  use: { channel: process.env.PW_CHANNEL || undefined, locale: 'zh-TW', trace: 'retain-on-failure' },
})
