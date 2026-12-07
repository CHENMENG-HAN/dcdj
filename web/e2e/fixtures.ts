import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { test as base } from '@playwright/test'

export { expect } from '@playwright/test'

const FIRST_PORT = 8100
const BOT_DIR = path.resolve(import.meta.dirname, '..', '..', 'bot')
const DIST_DIR = path.resolve(import.meta.dirname, '..', 'dist')

/** Resolves once the backend answers (401 on /api/me means "up, not signed in"); rejects if the process dies first. */
async function waitUntilUp(child: ChildProcess, url: string, output: () => string) {
  let exited: number | null | undefined
  child.once('exit', (code) => (exited = code))
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    if (exited !== undefined) throw new Error(`fake backend exited with code ${exited} before it was up:\n${output()}`)
    try {
      const res = await fetch(`${url}/api/me`)
      // A stale process from an earlier run on this port would also answer: only trust our own child.
      if (res.status === 401 && exited === undefined) return
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`fake backend did not answer at ${url} within 60s:\n${output()}`)
}

/** Stops the child and waits until it is gone (on Windows kill() is a hard TerminateProcess, which is fine for an in-memory fake). */
async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  child.kill()
  await Promise.race([gone, new Promise((r) => setTimeout(r, 5_000))])
}

/**
 * Every Playwright worker gets its own fake backend (own port, own in-memory queue, voice mode and rate limits),
 * so specs running in parallel never see each other's state. The backend is the bot's `fakeMain.ts` run
 * directly by node (through tsx), not through `npm run`, so killing the child really kills the server.
 * `parallelIndex` (0..workers-1, reused when a worker restarts) keeps the port stable and bounded.
 */
export const test = base.extend<object, { backendURL: string }>({
  backendURL: [
    // eslint-disable-next-line no-empty-pattern -- Playwright needs a destructured first argument
    async ({}, provide, workerInfo) => {
      const port = FIRST_PORT + workerInfo.parallelIndex
      const url = `http://localhost:${port}`
      const child = spawn(process.execPath, ['--import', 'tsx', 'src/fakeMain.ts'], {
        cwd: BOT_DIR,
        env: { ...process.env, FAKE_PORT: String(port), FAKE_PUBLIC_URL: url, FAKE_STATIC_DIR: DIST_DIR, FAKE_QUIZ_FAST: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let log = ''
      const collect = (d: Buffer) => (log = (log + d.toString()).slice(-4000))
      child.stdout?.on('data', collect)
      child.stderr?.on('data', collect)
      try {
        await waitUntilUp(child, url, () => log)
        process.env.E2E_BACKEND_URL = url // each worker is its own process, so this is per backend
        await provide(url)
      } finally {
        await stop(child)
      }
    },
    { scope: 'worker', timeout: 90_000 },
  ],
  baseURL: async ({ backendURL }, provide) => {
    await provide(backendURL)
  },
})
