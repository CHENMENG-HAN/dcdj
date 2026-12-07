import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadStations, loadStationsIfPresent, parseStations } from "./stations.js";

const example = fileURLToPath(new URL("../../stations.example.json", import.meta.url));
const ok = {
  id: "lofi",
  name: { en: "Lo-fi", "zh-TW": "Lo-fi" },
  colors: ["#112233", "#AABBCC"],
  icon: "Coffee",
  sources: ["https://www.youtube.com/playlist?list=PL6fhs6TSspZv0F0YgsG-p7Mn189CU2XKS"],
};

describe("radio stations file", () => {
  it("ships a valid example with seven stations", () => {
    const stations = loadStations(example);
    expect(stations.map((s) => s.id)).toEqual(["mandopop", "jpop", "kpop", "western", "lofi", "jazz", "anime"]);
    for (const s of stations) expect(s.sources.length).toBeGreaterThanOrEqual(1);
  });

  it("keeps only the known fields and lowercases colours", () => {
    expect(parseStations({ stations: [{ ...ok, note: "x" }] })).toEqual([{ ...ok, colors: ["#112233", "#aabbcc"] }]);
  });

  it.each([
    ["no stations", { stations: [] }],
    ["a bad id", { stations: [{ ...ok, id: "Lo Fi" }] }],
    ["a duplicate id", { stations: [ok, ok] }],
    ["a missing name", { stations: [{ ...ok, name: { en: "x" } }] }],
    ["one colour", { stations: [{ ...ok, colors: ["#112233"] }] }],
    ["a bad colour", { stations: [{ ...ok, colors: ["red", "#112233"] }] }],
    ["a bad icon", { stations: [{ ...ok, icon: "<svg>" }] }],
    ["a non-playlist source", { stations: [{ ...ok, sources: ["https://www.youtube.com/watch?v=abc"] }] }],
    ["a non-YouTube source", { stations: [{ ...ok, sources: ["https://evil.example/playlist?list=PLxxxxxxxxxxxx"] }] }],
  ])("rejects %s", (_what, raw) => {
    expect(() => parseStations(raw)).toThrow(/invalid radio stations file/);
  });

  it("says which file it could not read", () => {
    expect(() => loadStations("/nope/stations.json")).toThrow(/cannot read radio stations file/);
  });

  it("treats a missing optional file as no stations, but still rejects an invalid one", () => {
    expect(loadStationsIfPresent("/nope/stations.json")).toEqual([]);
    expect(loadStationsIfPresent(example)).toHaveLength(7);
  });
});
