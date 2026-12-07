import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { DEV_GUILD, DEV_USER, startFakeBackend } from "./fakeBackend.js";
import { signToken } from "./session.js";

const ORIGIN = "http://localhost:5173";
const started: Awaited<ReturnType<typeof startFakeBackend>>[] = [];
afterEach(async () => {
  for (const b of started.splice(0)) await b.close();
});

async function backend(opts: { lyrics?: boolean; lyricsDelayMs?: number } = {}) {
  const b = await startFakeBackend({ port: 0, publicUrl: ORIGIN, log: pino({ level: "silent" }), voice: "same", lyricsDelayMs: 5, ...opts });
  started.push(b);
  const cookie = `dcdj_session=${signToken({ uid: DEV_USER.id, name: DEV_USER.name, exp: Math.floor(Date.now() / 1000) + 3600 }, "fake-backend-session-secret-0123456789abcdef")}`;
  const get = (url: string, lang?: string) => b.app.inject({ method: "GET", url, headers: { cookie, ...(lang ? { "accept-language": lang } : {}) } });
  const post = (url: string, payload?: unknown) =>
    b.app.inject({ method: "POST", url, headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, payload: payload === undefined ? undefined : JSON.stringify(payload) });
  /** Plays a song and returns the id of what is now playing. */
  const playing = async (query: string) => {
    const res = await post(`/api/g/${DEV_GUILD}/play`, { query, placement: "now" });
    expect(res.statusCode).toBe(200);
    return (await get(`/api/g/${DEV_GUILD}`)).json().state.current.id as string;
  };
  const lyrics = (trackId: string, query = "", lang?: string) => get(`/api/g/${DEV_GUILD}/lyrics?trackId=${trackId}${query}`, lang);
  return { get, post, playing, lyrics };
}

describe("fake backend: lyrics", () => {
  it("advertises the feature, and drops it when switched off", async () => {
    expect((await (await backend()).get(`/api/g/${DEV_GUILD}`)).json().features.lyrics).toBe(true);
    const off = await backend({ lyrics: false });
    expect((await off.get(`/api/g/${DEV_GUILD}`)).json().features.lyrics).toBe(false);
    expect((await off.get(`/api/g/${DEV_GUILD}/lyrics?trackId=1`)).statusCode).toBe(404);
  });

  it("answers nothing_playing while idle", async () => {
    const { lyrics } = await backend();
    const res = await lyrics("1");
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("nothing_playing");
  });

  it("has synced lyrics spread over the song for the anime and lofi songs", async () => {
    const { playing, lyrics } = await backend();
    for (const query of ["https://example.test/c1", "https://example.test/c2", "https://example.test/c4"]) {
      const id = await playing(query);
      const body = (await lyrics(id)).json();
      expect(body.status, query).toBe("synced");
      expect(body.trackId).toBe(id);
      expect(body.url).toBe(query);
      expect(body.lines.length).toBeGreaterThan(5);
      expect(body.match.trackName).toBeTruthy();
      const times = body.lines.map((l: { timeMs: number }) => l.timeMs);
      expect([...times].sort((a, b) => a - b)).toEqual(times);
    }
  });

  it("has plain lyrics for one song, instrumental for another, none for the rest", async () => {
    const { playing, lyrics } = await backend();
    const plain = (await lyrics(await playing("https://example.test/c3"))).json();
    expect(plain.status).toBe("plain");
    expect(plain.plain).toContain("\n");
    expect((await lyrics(await playing("https://example.test/c7"))).json()).toMatchObject({ status: "instrumental" });
    const none = (await lyrics(await playing("https://example.test/c8"))).json();
    expect(none.status).toBe("none");
    expect(none.lines).toBeUndefined();
  });

  it("answers 409 for a track that is not the current one", async () => {
    const { playing, lyrics } = await backend();
    const id = await playing("https://example.test/c1");
    const res = await lyrics(String(Number(id) + 100));
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("track_changed");
  });

  it("a report makes the song show as none, or falls back per-source when alternatives exist", async () => {
    const { playing, lyrics, post } = await backend();
    const c2 = await playing("https://example.test/c2");
    expect((await lyrics(c2)).json().status).toBe("synced");
    expect((await post(`/api/g/${DEV_GUILD}/lyrics/report`, { trackId: c2 })).statusCode).toBe(204);
    expect((await lyrics(c2)).json().status).toBe("none");

    const c1 = await playing("https://example.test/c1");
    const initial = (await lyrics(c1)).json();
    expect(initial.source).toBe("lrclib");
    expect(initial.available).toHaveLength(3);
    expect((await lyrics(c1, "&source=youtube&lang=zh-Hant")).json()).toMatchObject({ status: "synced", source: "youtube", lang: "zh-Hant" });

    expect((await post(`/api/g/${DEV_GUILD}/lyrics/report`, { trackId: c1, source: "lrclib" })).statusCode).toBe(204);
    const afterLrclib = (await lyrics(c1, "", "zh-TW")).json();
    expect(afterLrclib).toMatchObject({ status: "synced", source: "youtube", lang: "zh-Hant" });
    expect(afterLrclib.available).toHaveLength(2);
  });

  it("c6 has only YouTube CC and auto-selects by Accept-Language", async () => {
    const { playing, lyrics } = await backend();
    const id = await playing("https://example.test/c6");
    expect((await lyrics(id, "", "zh-TW")).json()).toMatchObject({ status: "synced", source: "youtube", lang: "zh-Hant" });
    expect((await lyrics(id, "", "en")).json()).toMatchObject({ status: "synced", source: "youtube", lang: "ja" });
  });
});
