import { describe, expect, it } from "vitest";
import { parseTimestamp } from "./time.js";

describe("parseTimestamp", () => {
  it("parses seconds, mm:ss and hh:mm:ss", () => {
    expect(parseTimestamp("90")).toBe(90_000);
    expect(parseTimestamp("1:30")).toBe(90_000);
    expect(parseTimestamp("01:02:03")).toBe(3_723_000);
    expect(parseTimestamp(" 0:05 ")).toBe(5_000);
  });

  it("rejects malformed input", () => {
    for (const bad of ["", "abc", "1:", ":30", "1:60", "1:2:3:4", "-5", "1.5", "1:7x"]) {
      expect(parseTimestamp(bad), bad).toBeNull();
    }
  });
});
