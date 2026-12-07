/**
 * `npm run dev:fake`: the web console's API backed by in-memory fakes (no Discord, no music
 * server). Login succeeds immediately as "Dev User". For frontend development and smoke tests.
 *
 * FAKE_PORT (3235), FAKE_HOST (127.0.0.1), FAKE_PUBLIC_URL (http://localhost:5173), FAKE_STATIC_DIR (serve a built
 * frontend from the same origin), FAKE_VOICE (same | idle | other | none; default idle),
 * FAKE_SPOTIFY (0 turns Spotify links off, to see the disabled state), FAKE_LYRICS (0 turns lyrics off), FAKE_OWNER (0 stops the Dev User being an
 * instance owner, to see the page without the admin tab), FAKE_QUIZ_FAST (1 shortens the quiz countdown and reveal, for browser tests), FAKE_DEMO (1 gives
 * c2 a made-up name, for the README's demo media).
 *
 * Dev-only switches while it runs: /dev/voice?mode=..., /dev/perms?manage=0|1&role=0|1&others=N (DJ rule and the
 * settings page), /dev/alone, /dev/server-restart, /dev/quiz?action=end|join|answer&choice=N (a quiz rival: paste
 * https://example.test/quiz-mix as the quiz's link for songs it can name).
 */
import { startFakeBackend, type FakeDirectory } from "./web/fakeBackend.js";

const port = Number(process.env.FAKE_PORT ?? 3235);
const backend = await startFakeBackend({
  port,
  host: process.env.FAKE_HOST,
  publicUrl: process.env.FAKE_PUBLIC_URL ?? "http://localhost:5173",
  staticDir: process.env.FAKE_STATIC_DIR,
  voice: process.env.FAKE_VOICE as FakeDirectory["voice"] | undefined,
  spotify: process.env.FAKE_SPOTIFY !== "0",
  lyrics: process.env.FAKE_LYRICS !== "0",
  owner: process.env.FAKE_OWNER !== "0",
  quizTimings: process.env.FAKE_QUIZ_FAST === "1" ? { countdownMs: 1_000, revealMs: 1_500 } : undefined,
});
console.log(`fake backend on http://127.0.0.1:${port}  (log in at ${process.env.FAKE_PUBLIC_URL ?? "http://localhost:5173"})`);

const stop = () => void backend.close().finally(() => process.exit(0));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
