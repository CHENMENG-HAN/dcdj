import { describe, expect, it } from "vitest";
import { quizName, scriptOf, titleKey } from "./names.js";

describe("quiz names", () => {
  it("prefers real metadata and trusts it", () => {
    const n = quizName({ title: "周杰倫 Jay Chou【告白氣球 Love Confession】Official MV", artist: "周杰倫", trackName: "告白氣球" });
    expect(n).toEqual({ title: "告白氣球", artist: "周杰倫", confident: true, script: "zh" });
  });

  it("parses an upload title into a confident song and artist", () => {
    const n = quizName({ title: "Taylor Swift - Shake It Off (Official Video)" });
    expect(n).toMatchObject({ title: "Shake It Off", artist: "Taylor Swift", confident: true, script: "latin" });
  });

  it("uses the channel as the artist when the title names none", () => {
    const n = quizName({ title: "Love Story (Official Music Video)", channel: "TaylorSwiftVEVO" });
    expect(n).toMatchObject({ title: "Love Story", artist: "Taylor Swift", confident: true });
  });

  it("is not confident without an artist or with leftovers in the name", () => {
    expect(quizName({ title: "Some Song" }).confident).toBe(false);
    expect(quizName({ title: "Artist - Song (Live at Budokan) [Remix]" }).confident).toBe(false);
    // Anime "song / artist show" titles only guess the artist.
    expect(quizName({ title: "紅蓮華 / LiSA 鬼滅の刃" }).confident).toBe(false);
  });

  it("is not confident when the song and the artist read the same", () => {
    expect(quizName({ title: "x", trackName: "", artist: "" }).confident).toBe(false);
    expect(quizName({ title: "Adele - Adele" }).confident).toBe(false);
  });

  it("shortens very long names", () => {
    const long = "A".repeat(80);
    const n = quizName({ title: "t", trackName: long, artist: "B" });
    expect(n.title.length).toBe(60);
    expect(n.title.endsWith("…")).toBe(true);
  });

  it("tells writing systems apart and compares names loosely", () => {
    expect(scriptOf("晴天")).toBe("zh");
    expect(scriptOf("夜に駆ける")).toBe("ja");
    expect(scriptOf("馬と鹿")).toBe("ja");
    // Han only: the artist tells Japanese from Chinese.
    expect(scriptOf("紅蓮華", "LiSA")).toBe("zh");
    expect(scriptOf("群青", "YOASOBI")).toBe("zh");
    expect(scriptOf("春泥棒", "ヨルシカ")).toBe("ja");
    expect(scriptOf("사랑", "")).toBe("ko");
    expect(scriptOf("Sunny Day")).toBe("latin");
    expect(scriptOf("1234")).toBe("other");
    expect(titleKey({ title: "Shake It Off!" })).toBe(titleKey({ title: "shake it off" }));
  });
});
