import { pino } from "pino";
import type { Config } from "./config.js";
import { checkConfig, formatResults } from "./configCheck.js";
import { MusicClient } from "./musicClient.js";

// `npm run check-config`, or in Docker: `docker compose run --rm bot check-config`.
// Exits 1 when any check fails, so it can gate a deploy script.

/** A music client for one check, closed afterwards, with its own deadline. */
async function withMusic<T>(cfg: Config, timeoutMs: number, run: (music: MusicClient) => Promise<T>): Promise<T> {
  const music = new MusicClient(cfg.musicAddr, cfg.musicAuthToken, cfg.protoPath, pino({ level: "silent" }));
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error("timed out"), { code: 4 })), timeoutMs); // 4 = DEADLINE_EXCEEDED
    });
    return await Promise.race([run(music), timeout]);
  } finally {
    clearTimeout(timer);
    music.close();
  }
}

// A Creative Commons song, so the check never depends on a particular label's catalog.
const TRIAL_QUERY = "Kevin MacLeod Monkeys Spinning Monkeys";

const results = await checkConfig(process.env, {
  fetch,
  musicInfo: (cfg) => withMusic(cfg, 10_000, (music) => music.getInfo()),
  musicTrial: (cfg) =>
    withMusic(cfg, 45_000, async (music) => {
      const [hit] = await music.search(TRIAL_QUERY, 1);
      if (!hit) return null;
      const [prepared] = await music.prepare([hit.url]);
      return prepared?.playable ? (prepared.track?.title ?? hit.title) : null;
    }),
});
console.log(formatResults(results));
process.exitCode = results.some((r) => r.status === "fail") ? 1 : 0;
