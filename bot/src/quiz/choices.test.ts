import { describe, expect, it } from "vitest";
import { pickChoices, shuffled } from "./choices.js";
import type { QuizName } from "./names.js";

const name = (title: string, artist: string, script: QuizName["script"] = "latin", confident = true): QuizName => ({ title, artist, confident, script });

/** A deterministic sequence in [0, 1). */
function seq(...values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length]!;
}

describe("quiz choices", () => {
  const answer = name("Answer", "Ann");

  it("offers names an earlier round already showed only when nothing else fits", () => {
    const pool = [name("B", "Bob"), name("C", "Cat"), name("D", "Dan"), name("E", "Eve"), name("F", "Fay")];
    const shown = new Set(["b", "c"]);
    for (let i = 0; i < 20; i++) {
      const titles = pickChoices(answer, pool, [], Math.random, "song", shown)!.choices.map((c) => c.title);
      expect(titles).not.toContain("B");
      expect(titles).not.toContain("C");
    }
    // Two fresh names are not enough: one shown name fills the third place.
    const few = pickChoices(answer, pool.slice(0, 4), [], Math.random, "song", shown)!.choices.map((c) => c.title);
    expect(few).toEqual(expect.arrayContaining(["D", "E"]));
  });

  it("puts the answer among three distractors at the reported index", () => {
    const pool = [name("B", "Bob"), name("C", "Cat"), name("D", "Dan"), name("E", "Eve")];
    const out = pickChoices(answer, pool, [], seq(0.3, 0.7, 0.1, 0.9, 0.5))!;
    expect(out.choices).toHaveLength(4);
    expect(out.choices[out.correct]).toEqual({ title: "Answer", artist: "Ann" });
    const titles = out.choices.map((c) => c.title);
    expect(new Set(titles).size).toBe(4);
  });

  it("never uses unconfident names, the answer's song name or a second copy of a song", () => {
    const pool = [name("answer!", "Zed"), name("B", "Bob", "latin", false), name("C", "Cat"), name("c", "Cy"), name("D", "Dan"), name("E", "Eve")];
    const out = pickChoices(answer, pool, [], Math.random)!;
    const keys = out.choices.map((c) => c.title.toLowerCase());
    expect(keys.filter((k) => k.startsWith("answer"))).toHaveLength(1);
    expect(keys).not.toContain("b");
    expect(keys.filter((k) => k === "c")).toHaveLength(1);
  });

  it("prefers the answer's writing system and the game's own source", () => {
    const zhAnswer = name("晴天", "周杰倫", "zh");
    const pool = [name("Latin", "L1"), name("稻香", "周杰倫"), name("小幸運", "田馥甄", "zh"), name("演員", "薛之謙", "zh")];
    const backup = [name("告白", "某人", "zh"), name("Other", "L2")];
    for (let i = 0; i < 20; i++) {
      const out = pickChoices(zhAnswer, pool.map((p) => ({ ...p, script: p.title === "Latin" ? "latin" : "zh" })), backup, Math.random)!;
      const titles = out.choices.map((c) => c.title).sort();
      // Two same-script pool songs by other artists, then the backup's same-script song before any Latin one.
      expect(titles).toEqual(["告白", "小幸運", "晴天", "演員"].sort());
    }
  });

  it("keeps Chinese names out of a Japanese song's choices while Japanese ones are left", () => {
    const jaAnswer = name("夜に駆ける", "YOASOBI", "ja");
    const pool = [name("晴天", "周杰倫", "zh"), name("稻香", "周杰倫", "zh"), name("小幸運", "田馥甄", "zh"), name("春泥棒", "ヨルシカ", "ja")];
    const backup = [name("マリーゴールド", "あいみょん", "ja"), name("ドライフラワー", "優里", "ja"), name("演員", "薛之謙", "zh")];
    for (let i = 0; i < 20; i++) {
      const titles = pickChoices(jaAnswer, pool, backup, Math.random)!.choices.map((c) => c.title).sort();
      expect(titles).toEqual(["ドライフラワー", "マリーゴールド", "夜に駆ける", "春泥棒"].sort());
    }
  });

  it("allows same-artist distractors only when other artists run out", () => {
    const pool = [name("B", "Ann"), name("C", "Ann"), name("D", "Dan")];
    const out = pickChoices(answer, pool, [], Math.random)!;
    expect(out.choices.map((c) => c.title).sort()).toEqual(["Answer", "B", "C", "D"]);
  });

  it("gives up when there are not three usable distractors", () => {
    expect(pickChoices(answer, [name("B", "Bob"), name("C", "Cat")], [], Math.random)).toBeNull();
  });

  it("shuffles without losing or duplicating items", () => {
    const items = [1, 2, 3, 4, 5];
    expect(shuffled(items, Math.random).sort()).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4, 5]); // the input is left alone
  });
});
