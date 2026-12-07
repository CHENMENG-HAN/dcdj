/**
 * DEVELOPMENT / TEST ONLY. Stand-in for the lyrics service so the console's lyrics tab can be
 * developed offline: canned lyrics for some of the fake catalog's songs (see fakeBackend.ts), after
 * a short artificial delay so the loading state shows. Never touches the network.
 */
import type { LyricLine } from "../lyrics/lrc.js";
import {
  LyricsTimeoutError,
  type LyricsGetOptions,
  type LyricsResult,
  type LyricsService,
  type LyricsSource,
  type LyricsSourceOption,
  type LyricsTrack,
} from "../lyrics/service.js";
import { pickSubtitleLang } from "../lyrics/youtube.js";

/** Spreads lines evenly over the song, leaving a lead-in and a tail; the last line stays up to the end. */
function spread(texts: string[], durationMs: number): LyricLine[] {
  const lead = Math.min(4000, durationMs * 0.1);
  const step = (durationMs * 0.85 - lead) / texts.length;
  return texts.map((text, i) => ({ timeMs: Math.round(lead + i * step), text }));
}

const JAPANESE = [
  "夜明けの空に 光が走る", "静かな街が 目を覚ます", "", "君の声が 風に溶けて", "遠い記憶を 呼び起こす", "",
  "走り出した 胸の鼓動", "もう止まらない このメロディ", "", "ああ 明日へ 手を伸ばして", "ああ 何度でも 歌い続けよう", "",
  "星が消えても 僕らは行く", "光の方へ 声を重ねて", "", "ああ 明日へ 手を伸ばして", "ああ 何度でも 歌い続けよう",
];
const CHINESE = [
  "夜色漸漸地亮起來", "街燈把影子拉得很長", "", "你的笑聲像風吹過", "一轉身就藏進了記憶", "",
  "我們一起走過的路", "每一步都有光", "", "這首歌送給明天的你", "不管多遠 我都會唱下去",
];
const YT_JA_ALT = [
  "色香水の匂いがする", "君が笑うたび 揺れる心", "", "言葉にできない 想いを乗せて", "今日もまた 歌い続ける",
];
const YT_ZH_HANT = [
  "聞到色彩與香水的氣息", "每次你微笑 心就隨之搖曳", "", "乘載著無法言喻的心情", "今天也繼續唱下去",
];
const YT_C6_JA = [
  "長い旅の途中で 見つけた小さな光", "静かな夜に そっと響くメロディ", "", "どこまでも続く 道の上で", "僕らはまだ 夢を見ている",
];
const YT_C6_ZH = [
  "漫長旅途中 發現的微弱光芒", "在寧靜的夜晚 輕輕迴響的旋律", "", "在無盡延伸的道路上", "我們依然 做著夢",
];
const ENGLISH_SHORT = ["Rain on the window", "Coffee going cold", "Lo-fi on the speakers", "Nowhere else to be", "Let the evening slow", "Let the night unfold"];
const ENGLISH_PLAIN = [
  "Verse one, a few quiet words",
  "About an ordinary morning",
  "And the light on the kitchen floor",
  "",
  "Chorus, the part everyone knows",
  "Sing it loud or sing it low",
  "",
  "Verse two, the story moves along",
  "Until the very last line",
];

interface CannedEntry {
  lrclib?: (track: LyricsTrack) => LyricsResult;
  youtube?: { lang: string; label: string; lines: (track: LyricsTrack) => LyricLine[] }[];
}

/** What the fake catalog's songs have, by url. Everything else has none. */
const CANNED: Record<string, CannedEntry> = {
  "https://example.test/c1": {
    lrclib: (t) => ({ status: "synced", lines: spread(JAPANESE, t.durationMs), match: { trackName: "Iro Kousui", artistName: "Yoh Kamiyama" } }),
    youtube: [
      { lang: "ja", label: "日本語", lines: (t) => spread(YT_JA_ALT, t.durationMs) },
      { lang: "zh-Hant", label: "繁體中文", lines: (t) => spread(YT_ZH_HANT, t.durationMs) },
    ],
  },
  "https://example.test/c2": {
    lrclib: (t) => ({ status: "synced", lines: spread(CHINESE, t.durationMs), match: process.env.FAKE_DEMO === "1" ? { trackName: "Spiral Lights", artistName: "Midnight Echo" } : { trackName: "Spiral", artistName: "Longman" } }),
  },
  "https://example.test/c4": {
    lrclib: (t) => ({ status: "synced", lines: spread(ENGLISH_SHORT, t.durationMs), match: { trackName: "Beats to Relax", artistName: "Lofi Hip Hop Mix" } }),
  },
  "https://example.test/c3": {
    lrclib: () => ({ status: "plain", plain: ENGLISH_PLAIN.join("\n"), match: { trackName: "祈りの唄", artistName: "Official" } }),
  },
  "https://example.test/c6": {
    youtube: [
      { lang: "ja", label: "日本語", lines: (t) => spread(YT_C6_JA, t.durationMs) },
      { lang: "zh-Hant", label: "繁體中文", lines: (t) => spread(YT_C6_ZH, t.durationMs) },
    ],
  },
  "https://example.test/c7": {
    lrclib: () => ({ status: "instrumental", match: { trackName: "Study Beats", artistName: "Lofi Girl" } }),
  },
};

export class FakeLyrics implements Pick<LyricsService, "get" | "report"> {
  /** Reported keys (`${url}|lrclib` or `${url}|youtube|${lang}`): they are skipped from then on. */
  readonly reported = new Set<string>();

  constructor(private readonly delayMs = 600) {}

  async get(track: LyricsTrack, { waitMs, locale = "en", source, lang }: LyricsGetOptions): Promise<LyricsResult> {
    if (this.delayMs > waitMs) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      throw new LyricsTimeoutError();
    }
    await new Promise((resolve) => setTimeout(resolve, this.delayMs));

    const entry = CANNED[track.url];
    if (!entry) return { status: "none", available: [] };

    const lrclibUsable = Boolean(entry.lrclib) && !this.reported.has(`${track.url}|lrclib`);
    const ytUsable = (entry.youtube ?? []).filter((y) => !this.reported.has(`${track.url}|youtube|${y.lang}`));
    const available: LyricsSourceOption[] = [
      ...(lrclibUsable ? [{ source: "lrclib" as const, label: "LRCLIB" }] : []),
      ...ytUsable.map((y) => ({ source: "youtube" as const, lang: y.lang, label: y.label })),
    ];

    if (source === "lrclib") {
      if (!lrclibUsable) return { status: "none", available };
      return { ...entry.lrclib!(track), source: "lrclib", available };
    }

    if (source === "youtube") {
      const targetLang = lang ?? pickSubtitleLang(ytUsable.map((y) => ({ lang: y.lang, name: y.label })), locale);
      const hit = targetLang ? ytUsable.find((y) => y.lang === targetLang) : undefined;
      if (!hit) return { status: "none", available };
      return { status: "synced", source: "youtube", lang: hit.lang, lines: hit.lines(track), available };
    }

    const lrclibRes = lrclibUsable ? entry.lrclib!(track) : null;
    if (lrclibRes?.status === "synced") {
      return { ...lrclibRes, source: "lrclib", available };
    }
    if (ytUsable.length > 0) {
      const pickedLang = pickSubtitleLang(ytUsable.map((y) => ({ lang: y.lang, name: y.label })), locale);
      const hit = pickedLang ? ytUsable.find((y) => y.lang === pickedLang) : undefined;
      if (hit) {
        return { status: "synced", source: "youtube", lang: hit.lang, lines: hit.lines(track), available };
      }
    }
    if (lrclibRes) {
      return { ...lrclibRes, source: "lrclib", available };
    }
    return { status: "none", available };
  }

  report(url: string, source?: LyricsSource, lang?: string): void {
    if (source === "youtube" && lang) {
      this.reported.add(`${url}|youtube|${lang}`);
      return;
    }
    this.reported.add(`${url}|lrclib`);
  }
}
