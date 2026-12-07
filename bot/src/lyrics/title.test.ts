import { describe, expect, it } from "vitest";
import { analyzeTitle, artistFromChannel, normalize, parseTrackTitle, stripMarkers } from "./title.js";

describe("stripMarkers", () => {
  const cases: [string, string][] = [
    ["Song (Official Video)", "Song"],
    ["Song [Official Music Video]", "Song"],
    ["Song (Lyrics)", "Song"],
    ["Song (Official Audio)", "Song"],
    ["Song (MV)", "Song"],
    ["Song (M/V)", "Song"],
    ["Song [4K]", "Song"],
    ["Song (HD)", "Song"],
    ["Song (1080p HD)", "Song"],
    ["【MV】Song", "Song"],
    ["Song 【Official MV】", "Song"],
    ["歌名 (歌詞)", "歌名"],
    ["歌名 (中文字幕)", "歌名"],
    ["歌名【動態歌詞 Lyrics】", "歌名"],
    ["歌名 (Lyrics + Chinese Sub)", "歌名"],
    ["歌名（官方完整版）", "歌名"],
    ["Song (Official Lyric Video)", "Song"],
    ["Song (Color Coded Lyrics | Han/Rom/Eng)", "Song"],
    ["Song [Official Video] [4K Remaster]", "Song"],
    ["Song (feat. Someone Else)", "Song"],
    ["Song (ft. Someone) [Official Video]", "Song"],
    ["Song [Featuring A & B]", "Song"],
    ["Song ft. Someone Else", "Song"],
    ["Song feat. Someone Else (Lyrics)", "Song"],
    ["Artist feat. Guest - Song", "Artist - Song"],
    ["Artist ft. Guest | Song", "Artist | Song"],
    ["Artist - Song Official Video", "Artist - Song"],
    ["Artist - Song | Official Video", "Artist - Song"],
    ["Artist - Song Lyrics", "Artist - Song"],
    ["Artist - Song - Official Audio", "Artist - Song"],
    ["Artist - Song 歌詞", "Artist - Song"],
    ["Artist - Song MV", "Artist - Song"],
    // Brackets that are part of the song name stay.
    ["Song (Acoustic)", "Song (Acoustic)"],
    ["Song (Remastered 2011)", "Song (Remastered 2011)"],
    ["Song (Live at Budokan)", "Song (Live at Budokan)"],
    ["Song (Hello Version)", "Song (Hello Version)"],
    // Words that only look like markers.
    ["Hang On Han", "Hang On Han"],
    ["Full Moon", "Full Moon"],
    ["Moby", "Moby"],
    ["Official髭男dism - Pretender", "Official髭男dism - Pretender"],
    // Full-width forms are normalized.
    ["Ａｒｔｉｓｔ － Ｓｏｎｇ（Ｌｙｒｉｃｓ）", "Artist - Song"],
    ["  Song   (Lyrics)  ", "Song"],
    // Nothing left: keep the original.
    ["Official Video", "Official Video"],
    ["(Official Video)", "(Official Video)"],
  ];
  it.each(cases)("%s -> %s", (input, expected) => {
    expect(stripMarkers(input)).toBe(expected);
  });
});

describe("parseTrackTitle", () => {
  const cases: [string, string | undefined, { artist: string; track: string }][] = [
    // Artist - Title with the usual decoration
    ["Taylor Swift - Anti-Hero (Official Music Video)", "TaylorSwiftVEVO", { artist: "Taylor Swift", track: "Anti-Hero" }],
    ["Ed Sheeran - Shape of You [Official Video]", "Ed Sheeran", { artist: "Ed Sheeran", track: "Shape of You" }],
    ["Queen – Bohemian Rhapsody (Official Video Remastered)", "Queen Official", { artist: "Queen", track: "Bohemian Rhapsody" }],
    ["Daft Punk — Get Lucky ft. Pharrell Williams (Lyrics)", undefined, { artist: "Daft Punk", track: "Get Lucky" }],
    ["Coldplay | Yellow | Official Video", undefined, { artist: "Coldplay", track: "Yellow" }],
    ["Artist - Song - Live at Wembley", undefined, { artist: "Artist", track: "Song" }],
    ["Adele - Hello", "AdeleVEVO", { artist: "Adele", track: "Hello" }],
    ["The Weeknd - Blinding Lights (Official Audio)", "TheWeekndVEVO", { artist: "The Weeknd", track: "Blinding Lights" }],
    // Title only
    ["Song (Lyrics)", "Some Artist", { artist: "Some Artist", track: "Song" }],
    ["Bohemian Rhapsody (Official Video Remastered)", "Queen Official", { artist: "Queen", track: "Bohemian Rhapsody" }],
    ["Blinding Lights", "The Weeknd - Topic", { artist: "The Weeknd", track: "Blinding Lights" }],
    ["Imagine", undefined, { artist: "", track: "Imagine" }],
    ["Imagine", "", { artist: "", track: "Imagine" }],
    ["Imagine", "Official", { artist: "", track: "Imagine" }],
    // feat. before the separator and in the artist position
    ["Calvin Harris feat. Rihanna - This Is What You Came For (Official Video)", undefined, { artist: "Calvin Harris", track: "This Is What You Came For" }],
    ["Calvin Harris - This Is What You Came For (feat. Rihanna)", undefined, { artist: "Calvin Harris", track: "This Is What You Came For" }],
    ["Artist ft. Guest - Song [Official Audio]", undefined, { artist: "Artist", track: "Song" }],
    // Japanese
    ["YOASOBI「アイドル」 Official Music Video", "YOASOBI Official", { artist: "YOASOBI", track: "アイドル" }],
    ["YOASOBI『群青』Official Music Video", undefined, { artist: "YOASOBI", track: "群青" }],
    ["【MV】「夜に駆ける」YOASOBI", undefined, { artist: "", track: "夜に駆ける" }],
    ["「夜に駆ける」", "YOASOBI", { artist: "YOASOBI", track: "夜に駆ける" }],
    ["Official髭男dism - Pretender［Official Video］", undefined, { artist: "Official髭男dism", track: "Pretender" }],
    ["米津玄師 - Lemon (Official Video)", "米津玄師 Official", { artist: "米津玄師", track: "Lemon" }],
    ["米津玄師 - 感電 【Official Music Video】", undefined, { artist: "米津玄師", track: "感電" }],
    ["あいみょん - マリーゴールド【OFFICIAL MUSIC VIDEO】", undefined, { artist: "あいみょん", track: "マリーゴールド" }],
    ["Ado「うっせぇわ」MV", "Ado", { artist: "Ado", track: "うっせぇわ" }],
    // Chinese
    ["【MV】周杰倫 - 晴天", undefined, { artist: "周杰倫", track: "晴天" }],
    ["周杰倫 Jay Chou【告白氣球 Love Confession】Official MV", undefined, { artist: "周杰倫 Jay Chou", track: "告白氣球 Love Confession" }],
    ["周杰倫 - 稻香 (歌詞)", "周杰倫 Jay Chou", { artist: "周杰倫", track: "稻香" }],
    ["五月天 - 倔強 (中文字幕)", undefined, { artist: "五月天", track: "倔強" }],
    ["告五人 Accusefive - 愛在鳳凰花開時 官方歌詞版", undefined, { artist: "告五人 Accusefive", track: "愛在鳳凰花開時 官方歌詞版" }],
    ["鄧紫棋 G.E.M. - 光年之外 [Official Lyrics Video]", "G.E.M.鄧紫棋 Official", { artist: "鄧紫棋 G.E.M.", track: "光年之外" }],
    ["晴天", "周杰倫 Jay Chou 官方頻道", { artist: "周杰倫 Jay Chou", track: "晴天" }],
    // K-pop
    ["BTS (방탄소년단) 'Dynamite' Official MV", "HYBE LABELS", { artist: "BTS", track: "Dynamite" }],
    ["BLACKPINK - '뚜두뚜두 (DDU-DU DDU-DU)' M/V", undefined, { artist: "BLACKPINK", track: "뚜두뚜두 (DDU-DU DDU-DU)" }],
    ["NewJeans (뉴진스) 'Hype Boy' Official MV", undefined, { artist: "NewJeans", track: "Hype Boy" }],
    ["aespa 에스파 - Next Level | Lyrics [Han/Rom/Eng]", undefined, { artist: "aespa 에스파", track: "Next Level" }],
    // Topic and VEVO channels
    ["Levitating", "Dua Lipa - Topic", { artist: "Dua Lipa", track: "Levitating" }],
    ["Bad Guy", "BillieEilishVEVO", { artist: "Billie Eilish", track: "Bad Guy" }],
    ["Perfect", "Ed Sheeran VEVO", { artist: "Ed Sheeran", track: "Perfect" }],
    // Unparseable-ish
    ["【作業用BGM】Lofi Hip Hop Mix", "Lofi Girl", { artist: "Lofi Girl", track: "Lofi Hip Hop Mix" }],
    ["Official Video", "Someone", { artist: "Someone", track: "Official Video" }],
  ];
  it.each(cases)("%s [%s]", (title, channel, expected) => {
    expect(parseTrackTitle(title, channel)).toEqual(expected);
  });

  it("does not use the channel when the title names an artist", () => {
    expect(parseTrackTitle("Artist - Song", "Some Label")).toEqual({ artist: "Artist", track: "Song" });
  });
});

describe("analyzeTitle", () => {
  type Alt = { artist: string; track: string };
  const cases: [string, string | undefined, { artist: string; track: string; artistFrom: string; artistLoose?: true; alternatives: Alt[] }][] = [
    // K-pop: quoted song name, bracketed alias dropped, the channel never wins over the title
    ["BTS (방탄소년단) 'Dynamite' Official MV", "HYBE LABELS", { artist: "BTS", track: "Dynamite", artistFrom: "title", alternatives: [] }],
    ["BTS (방탄소년단) ‘Dynamite’ Official MV", "HYBE LABELS", { artist: "BTS", track: "Dynamite", artistFrom: "title", alternatives: [] }],
    ["TWICE \"Feel Special\" M/V", "JYP Entertainment", { artist: "TWICE", track: "Feel Special", artistFrom: "title", alternatives: [] }],
    // An apostrophe inside a word is not a quote
    ["Guns N' Roses - Don't Cry", undefined, { artist: "Guns N' Roses", track: "Don't Cry", artistFrom: "title", alternatives: [] }],
    // Mandarin: 【song】 after the artist; 【MV】 and 歌詞 are markers, not the song; bilingual halves are alternatives
    [
      "【MV】周杰倫 Jay Chou【晴天 Sunny Day】歌詞", "JVR Music",
      { artist: "周杰倫 Jay Chou", track: "晴天 Sunny Day", artistFrom: "title", alternatives: [{ artist: "周杰倫", track: "晴天" }, { artist: "Jay Chou", track: "Sunny Day" }] },
    ],
    [
      "鄧紫棋 G.E.M.【光年之外 Light Years Away】Official Music Video", "G.E.M.鄧紫棋",
      { artist: "鄧紫棋 G.E.M.", track: "光年之外 Light Years Away", artistFrom: "title", alternatives: [{ artist: "鄧紫棋", track: "光年之外" }, { artist: "G.E.M.", track: "Light Years Away" }] },
    ],
    ["【MV】五月天 Mayday【倔強】", undefined, { artist: "五月天 Mayday", track: "倔強", artistFrom: "title", alternatives: [{ artist: "五月天", track: "倔強" }, { artist: "Mayday", track: "倔強" }] }],
    // Anime: the leading 【work】 goes, the song comes first, " / " then the artist
    [
      "【鬼滅の刃】OP 紅蓮華 / LiSA 【歌詞付き】Demon Slayer Opening Full", "アニメ歌詞チャンネル",
      { artist: "LiSA Demon Slayer", track: "紅蓮華", artistFrom: "title", artistLoose: true, alternatives: [{ artist: "LiSA", track: "紅蓮華" }, { artist: "OP 紅蓮華", track: "LiSA Demon Slayer" }] },
    ],
    ["紅蓮華 / LiSA", undefined, { artist: "LiSA", track: "紅蓮華", artistFrom: "title", artistLoose: true, alternatives: [{ artist: "紅蓮華", track: "LiSA" }] }],
    ["【進撃の巨人】ED 美しき残酷な世界 / Linked Horizon【歌詞】", undefined, { artist: "Linked Horizon", track: "美しき残酷な世界", artistFrom: "title", artistLoose: true, alternatives: [{ artist: "Linked", track: "美しき残酷な世界" }, { artist: "ED 美しき残酷な世界", track: "Linked Horizon" }] }],
    // Channel fallbacks are flagged as such
    ["Levitating", "Dua Lipa - Topic", { artist: "Dua Lipa", track: "Levitating", artistFrom: "channel", alternatives: [] }],
    ["Imagine", "", { artist: "", track: "Imagine", artistFrom: "none", alternatives: [] }],
  ];
  it.each(cases)("%s [%s]", (title, channel, expected) => {
    expect(analyzeTitle(title, channel)).toEqual(expected);
  });
});

describe("artistFromChannel", () => {
  it.each([
    ["Dua Lipa - Topic", "Dua Lipa"],
    ["TaylorSwiftVEVO", "Taylor Swift"],
    ["Ed Sheeran VEVO", "Ed Sheeran"],
    ["Queen Official", "Queen"],
    ["Queen Official YouTube Channel", "Queen"],
    ["Official Pink Floyd", "Pink Floyd"],
    ["周杰倫 官方頻道", "周杰倫"],
    ["YOASOBI 公式チャンネル", "YOASOBI"],
    ["Lofi Girl", "Lofi Girl"],
    ["Official", ""],
    ["", ""],
  ])("%s -> %s", (channel, expected) => {
    expect(artistFromChannel(channel)).toBe(expected);
  });

  it("treats undefined as empty", () => {
    expect(artistFromChannel(undefined)).toBe("");
  });
});

describe("normalize", () => {
  it("lowercases, folds full-width forms and drops punctuation and whitespace", () => {
    expect(normalize("Hello, World!")).toBe("helloworld");
    expect(normalize("ＡＢＣ　１２３")).toBe("abc123");
    expect(normalize("Anti-Hero")).toBe("antihero");
    expect(normalize("  G.E.M. 鄧紫棋 ")).toBe("gem鄧紫棋");
    expect(normalize("アイドル")).toBe("アイドル");
    expect(normalize("ﾊﾞｯｸ")).toBe("バック");
  });

  it("returns an empty string for punctuation only", () => {
    expect(normalize("!!! ...")).toBe("");
  });
});
