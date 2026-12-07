/**
 * Turns the messy titles people upload ("【MV】Artist - Title (Official Video) ft. Someone") into
 * an artist and a song name that LRCLIB can match. Pure functions, no I/O.
 */

export interface ParsedTitle {
  /** Empty when neither the title nor the channel names one. */
  artist: string;
  /** The title with marker brackets, featured artists and the artist part removed. */
  track: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** Latin words only match as whole words, so "hd" does not fire inside "hdd". Longest first. */
const latin = (words: string[]) => `(?<![a-z0-9])(?:${words.map(escapeRe).join("|")})(?![a-z0-9])`;

/**
 * What a bracket may hold and still count as an upload marker rather than part of the song name:
 * "(Official Video)", "[Lyrics]", "【MV】", "(中文字幕)", "(1080p)".
 */
const MARKER_LATIN = [
  "official music video", "official lyric video", "official audio", "official video", "official visualizer", "official mv", "official m/v",
  "music video", "lyric video", "lyrics video", "audio only", "with lyrics", "color coded", "colour coded", "video clip", "han/rom/eng",
  "english sub", "eng sub", "engsub", "full version", "full ver", "official", "lyrical", "lyrics", "lyric", "visualizer", "visualiser",
  "audio", "video", "m/v", "mv", "subtitles", "subtitle", "subbed", "subs", "sub", "romaji", "english", "chinese", "japanese", "korean",
  "eng", "han", "rom", "cc", "hd", "hq", "uhd", "remastered", "remaster", "bgm",
];
const MARKER_CJK = [
  "動態歌詞", "动态歌词", "中文字幕", "中日字幕", "中日歌詞", "中日歌词", "官方完整版", "官方版", "官方", "完整版", "完整", "歌詞付き", "歌詞動画", "歌詞", "歌词",
  "字幕付き", "字幕", "中字", "中日", "中英", "日文", "韓文", "韩文", "英文", "中文", "日本語", "羅馬拼音", "罗马音", "拼音", "空耳", "高清", "高畫質", "高音質",
  "作業用", "作业用", "睡眠用", "勉強用", "无损", "無損", "音樂", "音乐", "影片", "公式", "ミュージックビデオ", "フル", "高画質",
];
const MARKER = new RegExp([latin(MARKER_LATIN), String.raw`\d{3,4}p`, String.raw`\d{1,2}k`, String.raw`\d{2,3}fps`, `(?:${MARKER_CJK.map(escapeRe).join("|")})`].join("|"), "giu");
const ONLY_PUNCTUATION = /^[\s\p{P}\p{S}]*$/u;

/** True when the text has nothing in it but marker words, spaces and punctuation. */
function isMarkerOnly(text: string): boolean {
  return ONLY_PUNCTUATION.test(text.replace(MARKER, " "));
}

/**
 * Marker words that may trail a title without brackets ("Artist - Title Official Video"). A much
 * shorter list than MARKER: a word like "Han" or "Full" is too likely to be part of a real name.
 */
const TRAILING_LATIN = latin(["official music video", "official lyric video", "official audio", "official video", "official mv", "official m/v", "music video", "lyric video", "lyrics video", "lyrics", "lyric", "audio", "visualizer", "m/v", "mv", "hd", "hq", "4k"]);
const TRAILING_CJK = ["動態歌詞", "动态歌词", "中文字幕", "歌詞", "歌词", "字幕", "官方版", "完整版", "高清"].join("|");
// Latin words already need a word boundary (so "Moby" is never cut at "by"); CJK ones need a separator before them.
const TRAILING_MARKERS = new RegExp(String.raw`(?:[\s,|/-]*(?:${TRAILING_LATIN})|[\s,|/-]+(?:${TRAILING_CJK}))+[\s|/-]*$`, "iu");

const BRACKETS = /\([^()]*\)|\[[^[\]]*\]|【[^】]*】|〖[^〗]*〗|〔[^〕]*〕|<[^<>]*>/gu;
const FEAT_WORD = String.raw`(?:feat|ft|featuring)\b\.?`;
const FEAT_BRACKETED = new RegExp(String.raw`\s*(?:\(|\[|【)\s*${FEAT_WORD}[^)\]】]*(?:\)|\]|】)`, "giu");
// Unbracketed: runs up to the next separator, bracket or the end.
const FEAT_PLAIN = new RegExp(String.raw`\s+${FEAT_WORD}\s*.*?(?=\s+[-–—|]\s+|\s*[|(\[【「『]|$)`, "giu");

const dropMarkerBrackets = (s: string) => s.replace(BRACKETS, (m) => (isMarkerOnly(m.slice(1, -1)) ? " " : m));

/**
 * The title as a human would read the song name: NFKC-normalized (full-width to half-width),
 * bracketed upload markers like "(Official Video)" or "【MV】" removed, featured artists removed,
 * trailing marker words ("Title Lyrics") removed, whitespace collapsed. Brackets that carry real
 * information, such as "(Acoustic)", stay. Falls back to the plain input when everything would go.
 */
export function stripMarkers(raw: string): string {
  const plain = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  let s = dropMarkerBrackets(plain);
  s = s.replace(FEAT_BRACKETED, " ").replace(FEAT_PLAIN, " ");
  s = dropMarkerBrackets(s.replace(/\s+/g, " ").trim()).replace(/\s+/g, " ").trim();
  const trimmed = s.replace(TRAILING_MARKERS, "").trim();
  // A title that is nothing but markers ("Official Video") is better kept than emptied.
  if (trimmed) s = trimmed;
  return s || plain;
}

/** Separators between artist and song: " - ", " – ", " — " (spaces required) and "|". */
const SEPARATOR = /\s+[-–—]\s+|\s*\|\s*/u;
/** Japanese style: Artist「Title」 or Artist『Title』. */
const CORNER_BRACKETS = /^(.*?)[「『]([^」』]+)[」』]/u;
const EDGE_JUNK = /^[\s\-–—|/:：・,]+|[\s\-–—|/:：・,]+$/gu;
const trimEdges = (s: string) => s.replace(EDGE_JUNK, "");

/** The artist a channel name implies: "Artist - Topic", "ArtistVEVO", "Artist Official" lose their suffix. */
export function artistFromChannel(channel: string | undefined): string {
  let s = (channel ?? "").normalize("NFKC").trim();
  if (!s) return "";
  s = s.replace(/\s*-\s*topic$/i, "");
  const glued = /[a-z0-9]vevo$/i.test(s);
  const suffix = /\s*(?:official(?:\s+youtube)?(?:\s+channel)?|vevo|官方(?:頻道|频道|網站|网站)?|公式(?:チャンネル)?)\s*$/i;
  const prefix = /^\s*(?:official|官方|公式)\s+/i;
  for (let i = 0; i < 3; i++) {
    const next = s.replace(suffix, "").replace(prefix, "");
    if (next === s) break;
    s = next;
  }
  // "TaylorSwiftVEVO" -> "Taylor Swift"
  if (glued) s = s.replace(/([a-z])([A-Z])/g, "$1 $2");
  return trimEdges(s);
}

export interface TitleAnalysis extends ParsedTitle {
  /** Where the artist came from. A channel name is only a guess: it must not narrow a search. */
  artistFrom: "title" | "channel" | "none";
  /** Set when the artist part may carry more than a name ("LiSA Demon Slayer" from "Song / LiSA Demon Slayer"): a search must not filter by it. */
  artistLoose?: true;
  /** Other readings worth one exact lookup each: the CJK-only or Latin-only halves of a bilingual name, or the sides swapped around " / ". */
  alternatives: { artist: string; track: string }[];
}

const HAS_CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** The CJK words and the Latin words of "晴天 Sunny Day"; each is undefined unless both kinds are present. */
export function scriptHalves(s: string): { cjk?: string; latin?: string } {
  const words = s.split(/\s+/).filter(Boolean);
  const cjk = words.filter((w) => HAS_CJK.test(w));
  const latinWords = words.filter((w) => !HAS_CJK.test(w) && /\p{L}/u.test(w));
  if (cjk.length === 0 || latinWords.length === 0) return {};
  return { cjk: cjk.join(" "), latin: latinWords.join(" ") };
}

/** Song first, then the artist: "紅蓮華 / LiSA". Trailing "Opening", "Full" and the like are not part of the artist. */
const ANIME_TAIL = /(?:\s+(?:tv\s*size|full(?:\s*ver\.?)?|opening|ending|op|ed|theme(?:\s*song)?|anime))+\s*$/i;
const ANIME_HEAD = /^(?:op|ed|opening|ending)\s*\d*\s+/i;
/** A bracket with a song name in it after the artist: Artist【Title】, Artist 'Title'. */
const BRACKET_TITLE = /^(.*?\S)\s*【([^】]+)】/u;
const QUOTED_TITLE = /^(.*?\S)\s+['"\u2018\u201c]([^'"\u2019\u201d]+)['"\u2019\u201d](?=\s|$)/u;
/** "BTS (방탄소년단)": the bracketed alias goes. */
const dropAliases = (s: string) => trimEdges(s.replace(/\s*[([][^()[\]]*[)\]]/g, " ").replace(/\s+/g, " ")) || s;

/**
 * Splits an upload title into artist and song name, using the channel when the title does not
 * name an artist, and says where the artist came from. The artist is "" when nobody names one.
 */
export function analyzeTitle(title: string, channel?: string): TitleAnalysis {
  let cleaned = stripMarkers(title);
  // 【鬼滅の刃】OP 紅蓮華 / LiSA: a leading bracket naming the work is not the song.
  const lead = /^【[^】]*】\s*(.+)$/u.exec(cleaned);
  if (lead && (/\s\/\s/.test(lead[1]!) || ANIME_HEAD.test(lead[1]!))) cleaned = lead[1]!;

  let artist = "";
  let track = cleaned;
  const alternatives: { artist: string; track: string }[] = [];
  let artistLoose = false;
  const noSeparator = (before: string) => !SEPARATOR.test(before);

  const corner = CORNER_BRACKETS.exec(cleaned);
  const wrapped = corner ? null : (BRACKET_TITLE.exec(cleaned) ?? QUOTED_TITLE.exec(cleaned));
  if (corner) {
    artist = dropAliases(trimEdges(corner[1]!));
    track = corner[2]!.trim();
  } else if (wrapped && noSeparator(wrapped[1]!)) {
    artist = dropAliases(trimEdges(wrapped[1]!));
    track = wrapped[2]!.trim();
  } else {
    const parts = cleaned.split(SEPARATOR).map((p) => p.trim()).filter((p) => p && !isMarkerOnly(p));
    if (parts.length >= 2) {
      // More than two parts is usually "Artist - Song - Live at ...": the extras are decoration.
      artist = parts[0]!;
      track = parts[1]!;
    } else if (parts.length === 1) {
      track = parts[0]!;
      const sides = track.split(/\s+\/\s+/).map((p) => p.trim()).filter((p) => p && !isMarkerOnly(p));
      if (sides.length === 2) {
        // Anime titles put the song first; the other order is tried as an alternative.
        const song = sides[0]!.replace(ANIME_HEAD, "").trim();
        const who = trimEdges(sides[1]!.replace(ANIME_TAIL, ""));
        if (song && who) {
          track = song;
          artist = who;
          artistLoose = true;
          // The show's name often trails the artist: the first word is the next best guess, the swapped sides the last.
          const firstWord = who.split(/\s+/)[0]!;
          if (firstWord !== who) alternatives.push({ artist: firstWord, track: song });
          alternatives.push({ artist: trimEdges(sides[0]!), track: who });
        }
      }
    }
  }

  track = trimEdges(track) || cleaned;
  let artistFrom: TitleAnalysis["artistFrom"] = artist ? "title" : "none";
  if (!artist) {
    artist = artistFromChannel(channel);
    if (artist) artistFrom = "channel";
  }
  if (artistFrom === "title" && artist && track) {
    const a = scriptHalves(artist);
    const t = scriptHalves(track);
    if (a.cjk || t.cjk) {
      alternatives.push({ artist: a.cjk ?? artist, track: t.cjk ?? track }, { artist: a.latin ?? artist, track: t.latin ?? track });
    }
  }
  const key = (x: { artist: string; track: string }) => `${normalize(x.artist)}|${normalize(x.track)}`;
  const seen = new Set([key({ artist, track })]);
  const unique = alternatives.filter((x) => x.artist && x.track && !seen.has(key(x)) && seen.add(key(x)));
  return { artist, track, artistFrom, ...(artistLoose ? { artistLoose: true as const } : {}), alternatives: unique };
}

/** Artist and song name from an upload title (see analyzeTitle). */
export function parseTrackTitle(title: string, channel?: string): ParsedTitle {
  const { artist, track } = analyzeTitle(title, channel);
  return { artist, track };
}

/** Comparison form: lowercase, full-width to half-width, no punctuation or whitespace. */
export function normalize(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}
