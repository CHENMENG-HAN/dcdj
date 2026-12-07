import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { status } from "@grpc/grpc-js";
import { describe, expect, it, vi } from "vitest";
import { checkConfig, type CheckDeps, formatResults } from "./configCheck.js";

const example = fileURLToPath(new URL("../stations.example.json", import.meta.url));
const dir = () => mkdtempSync(path.join(tmpdir(), "dcdj-check-"));

function env(over: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { DISCORD_TOKEN: "t", MUSIC_AUTH_TOKEN: "m", COMMAND_SCOPE: "global", DATABASE_PATH: path.join(dir(), "dcdj.sqlite"), RADIO_STATIONS_FILE: example, ...over };
}

function deps(over: Partial<CheckDeps> = {}): CheckDeps {
  return {
    fetch: vi.fn(async () => Response.json({ id: "123456789012345678", username: "dcdj" })) as unknown as typeof fetch,
    musicInfo: vi.fn(async () => ({ version: "0.1.0", ytdlpVersion: "2026.10.26" })),
    musicTrial: vi.fn(async () => "Monkeys Spinning Monkeys"),
    ...over,
  };
}

const failures = (results: { status: string; text: string }[]) => results.filter((r) => r.status === "fail").map((r) => r.text);

describe("check-config", () => {
  it("passes a working setup and says what it found", async () => {
    const d = deps();
    const results = await checkConfig(env(), d);
    expect(failures(results)).toEqual([]);
    const text = formatResults(results);
    expect(text).toContain("radio: 7 stations");
    expect(text).toContain("signed in as dcdj");
    expect(text).toContain("yt-dlp 2026.10.26");
    expect(text).toContain('playback: found and extracted "Monkeys Spinning Monkeys"');
    expect(text).toContain("All checks passed.");
    expect(d.fetch).toHaveBeenCalledWith("https://discord.com/api/v10/users/@me", expect.objectContaining({ headers: { Authorization: "Bot t" } }));
  });

  it("lists every settings problem and stops there", async () => {
    const d = deps();
    const results = await checkConfig({ COMMAND_SCOPE: "guild" }, d);
    expect(failures(results)).toHaveLength(3); // DEV_GUILD_ID, DISCORD_TOKEN, MUSIC_AUTH_TOKEN
    expect(d.fetch).not.toHaveBeenCalled();
    expect(formatResults(results)).toContain("3 problems found.");
  });

  it("reports a rejected Discord token", async () => {
    const results = await checkConfig(env(), deps({ fetch: (async () => new Response(null, { status: 401 })) as unknown as typeof fetch }));
    expect(failures(results)).toEqual([expect.stringMatching(/DISCORD_TOKEN was rejected/)]);
  });

  it.each([
    [status.UNAUTHENTICATED, /MUSIC_AUTH_TOKEN is not the same/],
    [status.UNAVAILABLE, /cannot reach 127\.0\.0\.1:50051/],
  ])("explains a music server error (gRPC %i)", async (code, message) => {
    const results = await checkConfig(env(), deps({ musicInfo: async () => Promise.reject(Object.assign(new Error("x"), { code })) }));
    expect(failures(results)).toEqual([expect.stringMatching(message)]);
  });

  it("only warns when the test song cannot be extracted, and skips it when the music server is down", async () => {
    for (const musicTrial of [async () => null, async () => Promise.reject(new Error("blocked"))]) {
      const results = await checkConfig(env(), deps({ musicTrial }));
      expect(failures(results)).toEqual([]);
      expect(results.find((r) => r.text.startsWith("playback:"))).toMatchObject({ status: "warn", text: expect.stringContaining("docs/faq.md") });
    }

    const d = deps({ musicInfo: async () => Promise.reject(Object.assign(new Error("x"), { code: status.UNAVAILABLE })) });
    const results = await checkConfig(env(), d);
    expect(d.musicTrial).not.toHaveBeenCalled();
    expect(results.some((r) => r.text.startsWith("playback:"))).toBe(false);
  });

  it("fails on an invalid stations file and warns when there is none", async () => {
    const bad = path.join(dir(), "stations.json");
    writeFileSync(bad, "{}");
    expect(failures(await checkConfig(env({ RADIO_STATIONS_FILE: bad }), deps()))).toEqual([expect.stringMatching(/^radio: invalid radio stations file/)]);

    const results = await checkConfig(env({ RADIO_STATIONS_FILE: "" }), deps());
    expect(results.find((r) => r.text.startsWith("radio:"))?.status).toMatch(/ok|warn/); // depends on a local bot/stations.json
  });

  it("warns when the web console is on but the pages were not built", async () => {
    const results = await checkConfig(env({ DISCORD_CLIENT_SECRET: "cs", SESSION_SECRET: "x".repeat(32), WEB_STATIC_DIR: dir() }), deps());
    expect(results.find((r) => r.text.startsWith("web console:"))).toMatchObject({ status: "warn" });
  });
});
