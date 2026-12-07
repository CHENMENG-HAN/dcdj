import { describe, expect, it } from "vitest";
import { chorusStartMs, firstSungMs, planClip } from "./clip.js";

const line = (s: number, text: string) => ({ timeMs: s * 1000, text });
const DURATION = 200_000;
const NEED = 25_000;

describe("quiz clip start", () => {
  const lyrics = [
    line(5, "Intro words"),
    line(20, "First verse"),
    line(50, "This is the chorus!"),
    line(55, "Second chorus line"),
    line(90, "Another verse"),
    line(120, "this is the chorus"),
    line(125, "Second chorus line"),
    line(150, "THIS IS THE CHORUS"),
    line(160, "oh"),
    line(161, "oh"),
    line(162, "oh"),
    line(163, "oh"),
  ];

  it("starts just before the first chorus line after the song's opening", () => {
    expect(chorusStartMs(lyrics, DURATION, NEED)).toBe(49_500);
  });

  it("ignores filler sounds but keeps short CJK lines", () => {
    const fillers = [line(40, "la la la"), line(41, "la la la"), line(42, "la la la"), line(60, "nanana"), line(61, "nanana"), line(70, "Yeah"), line(80, "Yeah")];
    expect(chorusStartMs(fillers, DURATION, NEED)).toBeNull();
    expect(chorusStartMs([line(40, "晴天"), line(100, "晴天")], DURATION, NEED)).toBe(39_500);
  });

  it("skips a repeated line that is only sung in the opening", () => {
    const opening = [line(10, "The hook line"), line(100, "The hook line"), line(110, "The hook line")];
    expect(chorusStartMs(opening, DURATION, NEED)).toBe(99_500);
  });

  it("finds nothing without a repeated line or when the chorus leaves too little song", () => {
    expect(chorusStartMs([line(30, "a b"), line(60, "c d")], DURATION, NEED)).toBeNull();
    expect(chorusStartMs([line(190, "Late night drive"), line(195, "Late night drive")], DURATION, NEED)).toBeNull();
    expect(chorusStartMs([], DURATION, NEED)).toBeNull();
  });

  it("finds where the singing starts, past credit lines and filler sounds", () => {
    expect(firstSungMs([line(0, "Opening"), line(1, "作詞：某人"), line(2, "Composer: Someone"), line(8, "oh oh oh"), line(31, "晴天的歌")])).toBe(31_000);
    expect(firstSungMs([line(2, "作曲：某人")])).toBeNull();
  });

  it("starts intro rounds just before the first sung line, or at 0 without lyrics", () => {
    expect(planClip("intro", DURATION, NEED, [line(30, "First verse here")], () => 0.5)).toEqual({ startMs: 26_000, skipSilence: true, from: "intro" });
    expect(planClip("intro", DURATION, NEED, [line(2, "First verse here")], () => 0.5).startMs).toBe(0);
    expect(planClip("intro", DURATION, NEED, null, () => 0.5)).toEqual({ startMs: 0, skipSilence: true, from: "intro" });
    expect(planClip("intro", 40_000, NEED, [line(30, "First verse here")], () => 0.5).startMs).toBe(0); // would leave too little song
  });

  it("plans chorus rounds from the lyrics when they tell", () => {
    expect(planClip("chorus", DURATION, NEED, lyrics, () => 0.5)).toEqual({ startMs: 49_500, skipSilence: true, from: "lyrics" });
  });

  it("falls back to a random point in the middle 30-60% of the song", () => {
    expect(planClip("chorus", DURATION, NEED, null, () => 0).startMs).toBe(60_000);
    expect(planClip("chorus", DURATION, NEED, null, () => 0.999_999).startMs).toBe(120_000);
    expect(planClip("chorus", DURATION, NEED, [], () => 0.5).from).toBe("random");
  });

  it("keeps a random start early enough to leave the round its playing time", () => {
    // 60% of 70 s is 42 s, but only 70 - 25 = 45 s may be used... and 30% is 21 s.
    const clip = planClip("chorus", 70_000, NEED, null, () => 0.999_999);
    expect(clip.startMs).toBeLessThanOrEqual(42_000);
    expect(planClip("chorus", 30_000, NEED, null, () => 0.5)).toEqual({ startMs: 0, skipSilence: true, from: "short" });
    expect(planClip("chorus", 0, NEED, null, () => 0.5).from).toBe("short");
  });
});
