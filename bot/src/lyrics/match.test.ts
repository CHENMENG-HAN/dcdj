import { describe, expect, it } from "vitest";
import { hasLyrics, isGuessedMatch, pickMatch, similarity } from "./match.js";
import type { LrclibRecord } from "./types.js";

let nextId = 1;
const rec = (over: Partial<LrclibRecord> = {}): LrclibRecord => ({
  id: nextId++,
  trackName: "Song",
  artistName: "Artist",
  albumName: "Album",
  duration: 200,
  instrumental: false,
  plainLyrics: "la la",
  syncedLyrics: "[00:01.00]la la",
  ...over,
});

describe("pickMatch: known duration", () => {
  const q = { track: "Song", artist: "Artist", durationMs: 200_000 };

  it("accepts only candidates within 3 seconds", () => {
    expect(pickMatch([rec({ duration: 203 })], q)).not.toBeNull();
    expect(pickMatch([rec({ duration: 197 })], q)).not.toBeNull();
    expect(pickMatch([rec({ duration: 203.5 })], q)).toBeNull();
    expect(pickMatch([rec({ duration: 150 })], q)).toBeNull();
  });

  it("ignores candidates with no duration", () => {
    expect(pickMatch([rec({ duration: null })], q)).toBeNull();
  });

  it("returns null for no candidates", () => {
    expect(pickMatch([], q)).toBeNull();
  });

  it("prefers synced over a closer plain-only candidate", () => {
    const plain = rec({ duration: 200, syncedLyrics: null });
    const synced = rec({ duration: 202 });
    expect(pickMatch([plain, synced], q)).toBe(synced);
  });

  it("among synced ones prefers the closest duration", () => {
    const far = rec({ duration: 202.5 });
    const near = rec({ duration: 200.4 });
    expect(pickMatch([far, near], q)).toBe(near);
  });

  it("then prefers the most similar song name", () => {
    const other = rec({ trackName: "Songbird Medley", duration: 200 });
    const same = rec({ trackName: "Song (Live)", duration: 200 });
    const best = rec({ trackName: "Song", duration: 200 });
    expect(pickMatch([other, same, best], q)).toBe(best);
    expect(pickMatch([other, same], q)).toBe(same);
  });

  it("prefers the identical song name over a synced longer one", () => {
    const rain = rec({ trackName: "Rain", syncedLyrics: null, duration: 200 });
    const rainOnMe = rec({ trackName: "Rain on Me", duration: 201 });
    expect(pickMatch([rainOnMe, rain], { track: "Rain", artist: "", durationMs: 200_000 })).toBe(rain);
    // Among identical names the usual order still applies.
    const syncedRain = rec({ trackName: "Rain", duration: 202 });
    expect(pickMatch([rain, syncedRain], { track: "Rain", artist: "", durationMs: 200_000 })).toBe(syncedRain);
  });

  it("skips records with nothing to show but keeps instrumental ones", () => {
    const empty = rec({ plainLyrics: null, syncedLyrics: null });
    const blank = rec({ plainLyrics: "  ", syncedLyrics: "" });
    const instrumental = rec({ plainLyrics: null, syncedLyrics: null, instrumental: true });
    expect(pickMatch([empty, blank], q)).toBeNull();
    expect(pickMatch([empty, instrumental], q)).toBe(instrumental);
  });

  it("rejects a different song of the same length, with or without a known artist", () => {
    const other = rec({ trackName: "Completely Different", artistName: "Artist" });
    expect(pickMatch([other], q)).toBeNull();
    expect(pickMatch([other], { ...q, artist: "" })).toBeNull();
  });

  it("accepts a title that contains or is contained in the wanted one", () => {
    expect(pickMatch([rec({ trackName: "Song (Remastered 2011)" })], q)).not.toBeNull();
    expect(pickMatch([rec({ trackName: "Song" })], { ...q, track: "Song - Single Edit" })).not.toBeNull();
  });

  it("accepts a near-identical CJK title", () => {
    const r = rec({ trackName: "告白氣球 Love Confession", artistName: "周杰倫" });
    expect(pickMatch([r], { track: "告白氣球", artist: "周杰倫", durationMs: 200_000 })).toBe(r);
    // Neither contains the other, but they share most character pairs (a typo-level difference).
    expect(pickMatch([rec({ trackName: "ひとりぼっち東京" })], { track: "ひとりぼっち京", artist: "", durationMs: 200_000 })).not.toBeNull();
  });

  it("with an artist mismatch needs the identical title", () => {
    expect(pickMatch([rec({ trackName: "Song", artistName: "Someone Else" })], q)).not.toBeNull();
    expect(pickMatch([rec({ trackName: "Song Remastered", artistName: "Someone Else" })], q)).toBeNull();
    expect(pickMatch([rec({ trackName: "Song Remastered", artistName: "Someone Else" })], { ...q, artist: "" })).not.toBeNull();
  });

  it("treats a zero duration as unknown", () => {
    expect(pickMatch([rec({ trackName: "Other", duration: 200 })], { ...q, durationMs: 0 })).toBeNull();
  });
});

describe("pickMatch: unknown duration", () => {
  const q = { track: "Anti-Hero", artist: "Taylor Swift" };

  it("needs the same normalized name and the same artist", () => {
    const ok = rec({ trackName: "Anti Hero", artistName: "Taylor Swift" });
    expect(pickMatch([ok], q)).toBe(ok);
    expect(pickMatch([rec({ trackName: "Anti-Hero Remix", artistName: "Taylor Swift" })], q)).toBeNull();
    expect(pickMatch([rec({ trackName: "Anti-Hero", artistName: "Somebody" })], q)).toBeNull();
  });

  it("accepts an artist that contains or is contained in the wanted one", () => {
    expect(pickMatch([rec({ trackName: "Anti-Hero", artistName: "Taylor Swift, Guest" })], q)).not.toBeNull();
    expect(pickMatch([rec({ trackName: "Anti-Hero", artistName: "Swift" })], q)).not.toBeNull();
  });

  it("does not let a one-character artist match by containment", () => {
    const adele = rec({ trackName: "Hello", artistName: "Adele" });
    expect(pickMatch([adele], { track: "Hello", artist: "A" })).toBeNull();
    expect(pickMatch([adele], { track: "Hello", artist: "A", durationMs: 200_000 })).not.toBeNull(); // the identical title carries it
    expect(pickMatch([rec({ trackName: "Hello Again", artistName: "Adele" })], { track: "Hello", artist: "A", durationMs: 200_000 })).toBeNull();
    // Equality always counts, however short; containment from two characters on.
    expect(pickMatch([rec({ trackName: "Hello", artistName: "A" })], { track: "Hello", artist: "A" })).not.toBeNull();
    expect(pickMatch([rec({ trackName: "Hello", artistName: "Ab" })], { track: "Hello", artist: "Abc" })).not.toBeNull();
  });

  it("ignores markers in the candidate's name and case or width differences", () => {
    expect(pickMatch([rec({ trackName: "ANTI-HERO (Official Video)", artistName: "TAYLOR SWIFT" })], q)).not.toBeNull();
    expect(pickMatch([rec({ trackName: "ａｎｔｉ－ｈｅｒｏ", artistName: "taylor swift" })], q)).not.toBeNull();
  });

  it("matches CJK names", () => {
    const r = rec({ trackName: "晴天", artistName: "周杰倫" });
    expect(pickMatch([r], { track: "晴天", artist: "周杰倫 Jay Chou" })).toBe(r);
    expect(pickMatch([r], { track: "稻香", artist: "周杰倫" })).toBeNull();
  });

  it("gives up without an artist: a title alone is not enough", () => {
    expect(pickMatch([rec({ trackName: "Anti-Hero" })], { track: "Anti-Hero", artist: "" })).toBeNull();
  });

  it("still prefers synced, then name similarity", () => {
    const plain = rec({ trackName: "Anti-Hero", artistName: "Taylor Swift", syncedLyrics: null });
    const synced = rec({ trackName: "Anti-Hero", artistName: "Taylor Swift" });
    expect(pickMatch([plain, synced], q)).toBe(synced);
  });
});

describe("isGuessedMatch", () => {
  it("needs a fitting title and, when known, the length, but ignores the artist", () => {
    const q = { track: "Song", durationMs: 200_000 };
    expect(isGuessedMatch(rec({ artistName: "Whoever" }), q)).toBe(true);
    expect(isGuessedMatch(rec({ trackName: "Other Thing" }), q)).toBe(false);
    expect(isGuessedMatch(rec({ duration: 230 }), q)).toBe(false);
  });

  it("without a length only the identical title passes", () => {
    expect(isGuessedMatch(rec(), { track: "Song" })).toBe(true);
    expect(isGuessedMatch(rec({ trackName: "Song Remastered" }), { track: "Song" })).toBe(false);
  });
});

describe("hasLyrics and similarity", () => {
  it("counts instrumental as having something to say", () => {
    expect(hasLyrics(rec({ plainLyrics: null, syncedLyrics: null, instrumental: true }))).toBe(true);
    expect(hasLyrics(rec({ plainLyrics: null, syncedLyrics: null }))).toBe(false);
  });

  it("scores equal strings 1, disjoint ones 0 and overlaps in between", () => {
    expect(similarity("abc", "abc")).toBe(1);
    expect(similarity("abc", "xyz")).toBe(0);
    expect(similarity("night", "nacht")).toBeGreaterThan(0);
    expect(similarity("antihero", "antiheroremix")).toBeGreaterThan(similarity("antihero", "hero"));
    expect(similarity("", "")).toBe(0);
    expect(similarity("a", "a")).toBe(1);
    expect(similarity("a", "b")).toBe(0);
  });
});
