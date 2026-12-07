import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import type { MusicEvent } from "../musicClient.js";
import type { QuizPublicState } from "../quiz/engine.js";
import { DEV_GUILD, DEV_USER, SimulatedMusic, startFakeBackend } from "./fakeBackend.js";
import { signToken } from "./session.js";

const ORIGIN = "http://localhost:5173";
const started: Awaited<ReturnType<typeof startFakeBackend>>[] = [];
afterEach(async () => {
  for (const b of started.splice(0)) await b.close();
});

async function backend() {
  const b = await startFakeBackend({ port: 0, publicUrl: ORIGIN, log: pino({ level: "silent" }), voice: "same", quizTimings: { countdownMs: 50, revealMs: 50 } });
  started.push(b);
  const cookie = `dcdj_session=${signToken({ uid: DEV_USER.id, name: DEV_USER.name, exp: Math.floor(Date.now() / 1000) + 3600 }, "fake-backend-session-secret-0123456789abcdef")}`;
  const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) => b.app.inject({ method, url, headers: { cookie, origin: ORIGIN }, payload });
  const quiz = async () => (await call("GET", `/api/g/${DEV_GUILD}/quiz`)).json<{ quiz: QuizPublicState | null }>().quiz;
  const until = async (ok: (q: QuizPublicState | null) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const q = await quiz();
      if (ok(q)) return q;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`quiz never got there: ${JSON.stringify(await quiz())}`);
  };
  return { b, call, until };
}

describe("SimulatedMusic: quiz cues", () => {
  it("starts a track at its own cue and does not echo the cue fields", async () => {
    let t = 0;
    const music = new SimulatedMusic(() => t);
    const events: MusicEvent[] = [];
    music.onEvent = (e) => events.push(e);
    await music.enqueueTracks("g", [{ id: "", title: "X", url: "https://example.test/x", durationMs: 100_000, requestedBy: "quiz", thumbnailUrl: "", startPositionMs: 40_000, openEarly: true, skipLeadingSilence: true }], "PLACEMENT_END", "");
    t += 1_000;
    expect((await music.getQueue("g")).positionMs).toBe(41_000);
    expect(events[0]?.trackStarted?.track).not.toHaveProperty("startPositionMs");
    expect(events[0]?.trackStarted?.track).not.toHaveProperty("openEarly");
  });
});

describe("fake backend: quiz", () => {
  it("plays a game from the quiz mix link through to the results, then gives the queue back", async () => {
    const { call, until } = await backend();
    expect((await call("POST", `/api/g/${DEV_GUILD}/play`, { query: "https://example.test/c3" })).statusCode).toBeLessThan(300);

    const created = await call("POST", `/api/g/${DEV_GUILD}/quiz`, { source: "url", url: "https://example.test/quiz-mix", rounds: 5, answerSeconds: 10 });
    expect(created.statusCode).toBe(201);
    expect(created.json<{ quiz: QuizPublicState }>().quiz.sourceLabel).toBe("Quiz Mix 猜歌精選");
    await until((q) => q?.canStart === true);
    expect((await call("POST", `/api/g/${DEV_GUILD}/quiz/start`)).statusCode).toBe(204);

    for (let round = 1; round <= 5; round++) {
      const q = await until((s) => s?.phase === "guessing" && s.round === round);
      expect(q!.question!.choices).toHaveLength(4);
      // The masked state never names the song while it is guessed.
      const state = (await call("GET", `/api/g/${DEV_GUILD}`)).json<{ state: { current: { title: string; url: string } | null } }>().state;
      expect(state.current?.url ?? "").toBe("");
      expect((await call("POST", `/api/g/${DEV_GUILD}/quiz/answer`, { round, choice: 0 })).statusCode).toBe(204);
      await until((s) => s?.phase !== "guessing" || s.round !== round);
    }
    const done = await until((q) => q?.phase === "results");
    expect(done!.results!.tracks).toHaveLength(5);
    // The song that was playing before the game comes back.
    for (let i = 0; i < 100; i++) {
      const cur = (await call("GET", `/api/g/${DEV_GUILD}`)).json<{ state: { current: { url: string } | null } }>().state.current;
      if (cur?.url === "https://example.test/c3") return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("the queue was not given back");
  });
});
