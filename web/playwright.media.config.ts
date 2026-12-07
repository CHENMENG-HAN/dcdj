import { defineConfig } from '@playwright/test'
import { STORAGE_STATE } from './e2e/helpers.ts'

/**
 * Records the README's demo clips and screenshots (e2e/media/readme.media.ts) against the fake backend, so they
 * show the real UI and can be made again after a redesign:
 *
 *   npm run build
 *   npx playwright test -c playwright.media.config.ts
 *   node e2e/media/encode.mjs        # clips -> docs/assets/demo.gif (needs ffmpeg on PATH)
 */
// Read by the fake backend each worker starts (e2e/fixtures.ts passes the environment on).
process.env.FAKE_DEMO = '1'

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results/media',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'list',
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/, use: { locale: 'zh-TW' } },
    {
      name: 'media',
      testMatch: /media\/readme\.media\.ts/,
      dependencies: ['setup'],
      use: {
        storageState: STORAGE_STATE,
        locale: 'en-US',
        colorScheme: 'dark',
        viewport: { width: 1280, height: 800 },
        video: { mode: 'on', size: { width: 1280, height: 800 } },
      },
    },
  ],
  use: { channel: process.env.PW_CHANNEL || undefined },
})
