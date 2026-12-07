import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { DEV_GUILD, DEV_USER, FAKE_AIKO, FAKE_MARCUS, startFakeBackend } from "./fakeBackend.js";
import { signToken } from "./session.js";

const ORIGIN = "http://localhost:5173";
const started: Awaited<ReturnType<typeof startFakeBackend>>[] = [];
afterEach(async () => {
  for (const b of started.splice(0)) await b.close();
});

async function backend() {
  const b = await startFakeBackend({ port: 0, publicUrl: ORIGIN, log: pino({ level: "silent" }), voice: "same" });
  started.push(b);
  const cookie = `dcdj_session=${signToken({ uid: DEV_USER.id, name: DEV_USER.name, exp: Math.floor(Date.now() / 1000) + 3600 }, "fake-backend-session-secret-0123456789abcdef")}`;
  const get = (url: string) => b.app.inject({ method: "GET", url, headers: { cookie } });
  return { b, get };
}

describe("fake backend: charts", () => {
  it("has song and requester rankings in every range, with ties", async () => {
    const { get } = await backend();
    const sizes: Record<string, number> = {};
    for (const range of ["week", "month", "all"]) {
      const tracks = (await get(`/api/g/${DEV_GUILD}/charts?kind=tracks&range=${range}`)).json().items as { rank: number; plays: number }[];
      const people = (await get(`/api/g/${DEV_GUILD}/charts?kind=requesters&range=${range}`)).json().items as { rank: number; user: { id: string } }[];
      expect(tracks.length, range).toBeGreaterThanOrEqual(10);
      expect(people.length, range).toBeGreaterThanOrEqual(3);
      expect(new Set(tracks.map((t) => t.rank)).size, `${range} ties`).toBeLessThan(tracks.length);
      sizes[range] = tracks.length;
    }
    expect(sizes.week!).toBeLessThanOrEqual(sizes.month!);
    expect(sizes.month!).toBeLessThanOrEqual(sizes.all!);
    expect(sizes.week!).toBeLessThan(sizes.all!);
  });

  it("lists Aiko and Marcus but never autoplay in the requester chart", async () => {
    const { get } = await backend();
    const { items } = (await get(`/api/g/${DEV_GUILD}/charts?kind=requesters&range=all`)).json() as { items: { user: { id: string; name: string } }[] };
    const ids = items.map((i) => i.user.id);
    expect(ids).toEqual(expect.arrayContaining([DEV_USER.id, FAKE_AIKO.id, FAKE_MARCUS.id]));
    expect(ids).not.toContain("autoplay");
    expect(items.find((i) => i.user.id === FAKE_AIKO.id)!.user.name).toBe(FAKE_AIKO.name);
  });

  it("feeds the home page's week row", async () => {
    const { get } = await backend();
    const home = (await get(`/api/g/${DEV_GUILD}/home`)).json();
    expect(home.charts).toHaveLength(10);
  });
});
