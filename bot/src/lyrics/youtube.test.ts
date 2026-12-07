import { describe, expect, it, vi } from "vitest";
import { parseLrc } from "./lrc.js";
import { fetchSubtitleTrack, formatLrc, isAllowedSubtitleUrl, parseJson3, parseVtt, pickSubtitleLang } from "./youtube.js";

describe("parseJson3", () => {
  it("parses events, joins segs, normalizes whitespace, strips noise and sorts by timeMs", () => {
    const raw = JSON.stringify({
      events: [
        { tStartMs: 5000, segs: [{ utf8: "Second\n  line" }] },
        { tStartMs: 1000, segs: [{ utf8: "First " }, { utf8: "line" }] },
        { tStartMs: 2000, segs: [{ utf8: "\n" }] },
        { tStartMs: 3000, segs: [{ utf8: "♪ ♪" }] },
        { tStartMs: 6000, segs: [{ utf8: "Second line" }] }, // consecutive duplicate
        { tStartMs: "bad", segs: [{ utf8: "skip" }] },
        { tStartMs: 7000 },
      ],
    });
    expect(parseJson3(raw)).toEqual([
      { timeMs: 1000, text: "First line" },
      { timeMs: 5000, text: "Second line" },
    ]);
  });

  it("returns empty array for malformed json3", () => {
    expect(parseJson3("not json")).toEqual([]);
    expect(parseJson3("{}")).toEqual([]);
  });
});

describe("parseVtt", () => {
  it("parses WebVTT cues, strips tags, decodes entities, skips metadata blocks and dedupes", () => {
    const raw = `\uFEFFWEBVTT
Kind: captions
Language: en

NOTE comment block
with multiple lines

STYLE
::cue { color: white; }

1
00:01.500 --> 00:04.000 align:start
<c>Hello &amp; welcome</c>

00:04.000 --> 00:06.000
Hello &amp; welcome

00:00:08.250 --> 00:00:10.000
<00:00:08.500><i>Line &lt;two&gt;</i> &quot;here&quot; &#39;now&#39;

00:00:12.000 --> 00:00:13.000
♫
`;
    expect(parseVtt(raw)).toEqual([
      { timeMs: 1500, text: "Hello & welcome" },
      { timeMs: 8250, text: 'Line <two> "here" \'now\'' },
    ]);
  });
});

describe("formatLrc", () => {
  it("encodes [mm:ss.xx]text and round-trips through parseLrc", () => {
    const lines = [
      { timeMs: 1230, text: "First line" },
      { timeMs: 65400, text: "Second line" },
    ];
    const lrc = formatLrc(lines);
    expect(lrc).toBe("[00:01.23]First line\n[01:05.40]Second line");
    expect(parseLrc(lrc)).toEqual(lines);
  });
});

describe("pickSubtitleLang", () => {
  const tracks = [
    { lang: "fr", name: "Français" },
    { lang: "en-US", name: "English (US)" },
    { lang: "ja", name: "日本語" },
    { lang: "zh-Hans", name: "中文（簡體）" },
    { lang: "zh-Hant", name: "中文（繁體）" },
  ];

  it("prefers Traditional Chinese then Simplified, ja, ko, en for zh-TW", () => {
    expect(pickSubtitleLang(tracks, "zh-TW")).toBe("zh-Hant");
    expect(pickSubtitleLang(tracks.filter((t) => t.lang !== "zh-Hant"), "zh-TW")).toBe("zh-Hans");
    expect(pickSubtitleLang([{ lang: "en", name: "En" }, { lang: "ja", name: "Ja" }], "zh-TW")).toBe("ja");
    expect(pickSubtitleLang([{ lang: "es", name: "Es" }, { lang: "ko", name: "Ko" }], "zh-TW")).toBe("ko");
    expect(pickSubtitleLang([{ lang: "es", name: "Es" }], "zh-TW")).toBe("es");
    expect(pickSubtitleLang([], "zh-TW")).toBeNull();
  });

  it("prefers English then ja, ko, zh for en", () => {
    expect(pickSubtitleLang(tracks, "en")).toBe("en-US");
    expect(pickSubtitleLang(tracks.filter((t) => !t.lang.startsWith("en")), "en")).toBe("ja");
    expect(pickSubtitleLang([{ lang: "fr", name: "Fr" }, { lang: "zh-TW", name: "繁體" }], "en")).toBe("zh-TW");
  });
});

describe("fetchSubtitleTrack and SSRF protection", () => {
  it("allows only https timedtext URLs on trusted YouTube/Google hosts", () => {
    expect(isAllowedSubtitleUrl("https://www.youtube.com/api/timedtext?v=abc")).not.toBeNull();
    expect(isAllowedSubtitleUrl("https://youtube.com/timedtext?v=abc")).not.toBeNull();
    expect(isAllowedSubtitleUrl("https://video.google.com/timedtext?v=abc")).not.toBeNull();

    expect(isAllowedSubtitleUrl("http://www.youtube.com/api/timedtext?v=abc")).toBeNull();
    expect(isAllowedSubtitleUrl("https://evil.example/api/timedtext?v=abc")).toBeNull();
    expect(isAllowedSubtitleUrl("https://www.youtube.com/watch?v=abc")).toBeNull();
    expect(isAllowedSubtitleUrl("https://user:pass@www.youtube.com/api/timedtext")).toBeNull();
    expect(isAllowedSubtitleUrl("https://www.youtube.com:8443/api/timedtext")).toBeNull();
  });

  it("rejects untrusted URLs without calling fetch", async () => {
    const fetcher = vi.fn();
    const res = await fetchSubtitleTrack({ lang: "en", name: "English", url: "https://evil.example/api/timedtext", ext: "json3" }, fetcher);
    expect(res).toEqual({ kind: "error" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("distinguishes empty (<2 lines on 200), ok, and transient error (403/5xx/network/oversize)", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ events: [{ tStartMs: 1000, segs: [{ utf8: "Only one" }] }] }), { status: 200 }));
    const one = await fetchSubtitleTrack({ lang: "en", name: "English", url: "https://www.youtube.com/api/timedtext?v=1", ext: "json3" }, fetcher);
    expect(one).toEqual({ kind: "empty" });
    expect(fetcher).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "error" }));

    const fetcher2 = vi.fn(async () => new Response("WEBVTT\n\n00:01.000 --> 00:02.000\nOne\n\n00:03.000 --> 00:04.000\nTwo\n", { status: 200 }));
    const ok = await fetchSubtitleTrack({ lang: "en", name: "English", url: "https://www.youtube.com/api/timedtext?v=1", ext: "vtt" }, fetcher2);
    expect(ok).toEqual({
      kind: "ok",
      lines: [
        { timeMs: 1000, text: "One" },
        { timeMs: 3000, text: "Two" },
      ],
    });

    const expired = await fetchSubtitleTrack({ lang: "en", name: "English", url: "https://www.youtube.com/api/timedtext?v=1", ext: "json3" }, async () => new Response("Gone", { status: 410 }));
    expect(expired).toEqual({ kind: "error" });

    const netErr = await fetchSubtitleTrack({ lang: "en", name: "English", url: "https://www.youtube.com/api/timedtext?v=1", ext: "json3" }, async () => {
      throw new Error("ECONNRESET");
    });
    expect(netErr).toEqual({ kind: "error" });
  });

  it("rejects responses larger than 1 MB as error", async () => {
    const big = "WEBVTT\n\n00:01.000 --> 00:02.000\n" + "x".repeat(1_100_000);
    const fetcher = vi.fn(async () => new Response(big, { status: 200 }));
    const res = await fetchSubtitleTrack({ lang: "en", name: "English", url: "https://www.youtube.com/api/timedtext?v=1", ext: "vtt" }, fetcher);
    expect(res).toEqual({ kind: "error" });
  });
});
