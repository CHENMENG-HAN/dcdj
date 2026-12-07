import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { Database } from "./database.js";
import { Settings } from "./settings.js";
import { SettingsSync } from "./settingsSync.js";

const log = pino({ level: "silent" });

function setup() {
  const db = new Database(":memory:");
  const settings = new Settings(db);
  const music = { setLimits: vi.fn(async (_l: unknown) => undefined), setGuildOptions: vi.fn(async (_g: string, _on: boolean) => undefined) };
  return { settings, music, sync: new SettingsSync(music, settings, log) };
}

describe("SettingsSync", () => {
  it("pushes the stored limits (minutes become milliseconds) and loudnorm for every guild that has it on", async () => {
    const { settings, music, sync } = setup();
    settings.setInstance({ limits: { maxQueue: 40, maxTrackMinutes: 5, maxPlaylistTracks: 12 } });
    settings.setGuild("g1", { loudnorm: true });
    settings.setGuild("g2", { loudnorm: false });
    settings.setGuild("g3", { loudnorm: true });
    expect(await sync.pushAll()).toBe(true);
    expect(music.setLimits).toHaveBeenCalledWith({ maxQueue: 40, maxTrackDurationMs: 300_000, maxPlaylistTracks: 12 });
    expect(music.setGuildOptions.mock.calls).toEqual([["g1", true], ["g3", true]]);
  });

  it("pushes the environment's initial limits when nothing was edited", async () => {
    const { music, sync } = setup();
    await sync.pushAll();
    expect(music.setLimits).toHaveBeenCalledWith({ maxQueue: 500, maxTrackDurationMs: 10_800_000, maxPlaylistTracks: 100 });
    expect(music.setGuildOptions).not.toHaveBeenCalled();
  });

  it("reports failure instead of throwing, and keeps going", async () => {
    const { settings, music, sync } = setup();
    settings.setGuild("g1", { loudnorm: true });
    settings.setGuild("g2", { loudnorm: true });
    music.setLimits.mockRejectedValueOnce(new Error("down"));
    music.setGuildOptions.mockRejectedValueOnce(new Error("down"));
    expect(await sync.pushAll()).toBe(false);
    expect(music.setGuildOptions).toHaveBeenCalledTimes(2);
  });
});
