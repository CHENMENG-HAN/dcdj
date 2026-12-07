import { describe, expect, it } from "vitest";
import { parseLrc } from "./lrc.js";

describe("parseLrc", () => {
  it("parses the timestamp precisions: mm:ss, mm:ss.x, mm:ss.xx, mm:ss.xxx", () => {
    expect(parseLrc("[00:01]a\n[00:02.5]b\n[00:03.25]c\n[00:04.125]d\n[01:05.07]e")).toEqual([
      { timeMs: 1000, text: "a" },
      { timeMs: 2500, text: "b" },
      { timeMs: 3250, text: "c" },
      { timeMs: 4125, text: "d" },
      { timeMs: 65_070, text: "e" },
    ]);
  });

  it("accepts a colon before the fraction and minutes above 59", () => {
    expect(parseLrc("[00:01:50]a\n[100:00.00]b")).toEqual([
      { timeMs: 1500, text: "a" },
      { timeMs: 6_000_000, text: "b" },
    ]);
  });

  it("splits a line with several timestamps into several lines", () => {
    expect(parseLrc("[00:10.00][00:50.00] chorus")).toEqual([
      { timeMs: 10_000, text: "chorus" },
      { timeMs: 50_000, text: "chorus" },
    ]);
  });

  it("sorts by time, keeping file order for equal times", () => {
    expect(parseLrc("[00:20.00]late\n[00:05.00]first\n[00:05.00]second")).toEqual([
      { timeMs: 5000, text: "first" },
      { timeMs: 5000, text: "second" },
      { timeMs: 20_000, text: "late" },
    ]);
  });

  it("drops metadata tags, blank lines and lines without a timestamp", () => {
    const text = "[ar:Artist]\n[ti:Title]\n[al:Album]\n[by:someone]\n[length: 03:20]\n\nplain words\n[00:01.00]sing\n   \n";
    expect(parseLrc(text)).toEqual([{ timeMs: 1000, text: "sing" }]);
  });

  it("keeps lines with empty text: they mark pauses", () => {
    expect(parseLrc("[00:01.00]a\n[00:05.00]\n[00:09.00]b")).toEqual([
      { timeMs: 1000, text: "a" },
      { timeMs: 5000, text: "" },
      { timeMs: 9000, text: "b" },
    ]);
  });

  it("applies [offset:] in ms, positive meaning earlier, never below zero", () => {
    expect(parseLrc("[offset:+500]\n[00:01.00]a\n[00:00.20]b")).toEqual([
      { timeMs: 0, text: "b" },
      { timeMs: 500, text: "a" },
    ]);
    expect(parseLrc("[00:01.00]a\n[offset:-250]")).toEqual([{ timeMs: 1250, text: "a" }]);
  });

  it("handles CRLF line endings and surrounding whitespace", () => {
    expect(parseLrc("  [00:01.00]  hello  \r\n[00:02.00]world\r\n")).toEqual([
      { timeMs: 1000, text: "hello" },
      { timeMs: 2000, text: "world" },
    ]);
  });

  it("strips enhanced per-word timestamps but keeps later brackets in the text", () => {
    expect(parseLrc("[00:01.00]<00:01.00>Hel<00:01.40>lo [world]")).toEqual([{ timeMs: 1000, text: "Hello [world]" }]);
  });

  it("keeps non-Latin text as is", () => {
    expect(parseLrc("[00:12.34]夜に駆ける")).toEqual([{ timeMs: 12_340, text: "夜に駆ける" }]);
  });

  it("returns nothing for text without any timestamp", () => {
    expect(parseLrc("just\nsome words")).toEqual([]);
    expect(parseLrc("")).toEqual([]);
  });
});
