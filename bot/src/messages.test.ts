import { describe, expect, it } from "vitest";
import { formatDuration, localeFromAcceptLanguage, messages, requesterLabel, resolveLocale } from "./messages.js";

const track = { id: "1", title: "Song", url: "u", durationMs: 90_000, requestedBy: "7", thumbnailUrl: "" };

describe("resolveLocale", () => {
  it("maps every zh variant to zh-TW", () => {
    for (const tag of ["zh-TW", "zh-CN", "zh-HK", "zh-Hant", "zh", "ZH-tw"]) expect(resolveLocale(tag), tag).toBe("zh-TW");
  });

  it("maps everything else, and missing values, to en", () => {
    for (const tag of ["en", "en-US", "ja", "fr", "", null, undefined]) expect(resolveLocale(tag), String(tag)).toBe("en");
  });
});

describe("localeFromAcceptLanguage", () => {
  it("takes plain values", () => {
    expect(localeFromAcceptLanguage("en")).toBe("en");
    expect(localeFromAcceptLanguage("zh-TW")).toBe("zh-TW");
  });

  it("takes the highest-priority entry", () => {
    expect(localeFromAcceptLanguage("zh-TW,en;q=0.8")).toBe("zh-TW");
    expect(localeFromAcceptLanguage("en;q=0.5, zh-CN;q=0.9")).toBe("zh-TW");
    expect(localeFromAcceptLanguage("en-US,en;q=0.9,zh-TW;q=0.8")).toBe("en");
  });

  it("falls back to en for empty, wildcard or unusable headers", () => {
    for (const h of [undefined, null, "", "*", "zh;q=0", "xx;q=abc"]) expect(localeFromAcceptLanguage(h), String(h)).toBe("en");
  });
});

describe("dictionaries", () => {
  it("pluralises English track counts", () => {
    expect(messages("en").playlistAdded("Mix", 1, 0, track, false)).toContain("1 track");
    expect(messages("en").playlistAdded("Mix", 3, 1, track, false)).toBe('📃 "Mix": 3 tracks, 1 skipped');
  });

  it("formats durations per locale", () => {
    expect(formatDuration(90_000, "en")).toBe("1:30");
    expect(formatDuration(0, "en")).toBe("Unknown length");
    expect(formatDuration(0, "zh-TW")).toBe("未知長度");
  });

  it("keeps the zh-TW strings", () => {
    expect(messages("zh-TW").queued(track, 2)).toBe("➕ **Song**（1:30）· 第 2 首");
    expect(messages("en").queued(track, 2)).toBe("➕ **Song** (1:30) · #2");
  });
});

describe("requesterLabel", () => {
  it("names the bot's own requesters and mentions people", () => {
    expect(requesterLabel(messages("en"), "autoplay")).toBe("Autoplay");
    expect(requesterLabel(messages("zh-TW"), "radio")).toBe("電台");
    expect(requesterLabel(messages("en"), "radio:lofi")).toBe("Radio");
    expect(requesterLabel(messages("en"), "7")).toBe("<@7>");
  });
});
