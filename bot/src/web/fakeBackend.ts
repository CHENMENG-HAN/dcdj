/**
 * DEVELOPMENT / TEST ONLY. An in-memory stand-in for Discord and the music server, so the web
 * console can be developed, demoed and smoke-tested without a bot token, a Discord login or a
 * music server. Never started by the real bot (see `fakeMain.ts`).
 */
import { fileURLToPath } from "node:url";
import { status } from "@grpc/grpc-js";
import { pino, type Logger } from "pino";
import { Autoplay } from "../autoplay.js";
import { Settings } from "../settings.js";
import type { LoopMode, MusicEvent, MusicLimits, Placement, PreparedTrack, QueueSnapshot, ResolveResult, SearchHit, ServerInfo, SubtitleTrack, TrackInfo } from "../musicClient.js";
import { type SpotifyClient, toTrackInfo } from "../spotify.js";
import { Database } from "../database.js";
import { recordHistory } from "../history.js";
import { PlayCounter } from "../plays.js";
import { QUIZ_REQUESTER, type QuizEngine, type QuizTimings } from "../quiz/engine.js";
import { createQuiz } from "../quiz/runtime.js";
import { loadQuizSource } from "../quiz/sources.js";
import { playForUser } from "../playFlow.js";
import { Radio } from "../radio/radio.js";
import { loadStations } from "../radio/stations.js";
import { SavedQueue } from "../savedQueue.js";
import { ClearUndoStore } from "../undoStore.js";
import type { DiscordOAuth } from "./discordOAuth.js";
import type { GuildDirectory, GuildRole, GuildSummary, MemberSummary } from "./directory.js";
import { GuildHub } from "./hub.js";
import { resolveListeners } from "./listeners.js";
import { type StationNames, toWebState } from "./adapter.js";
import { buildWebServer } from "./server.js";
import type { CoverImage } from "./cover.js";
import { registerStatic } from "./static.js";
import { FakeLyrics } from "./fakeLyrics.js";

export const DEV_USER = { id: "100000000000000001", name: "Dev User" };
export const DEV_GUILD = "111111111111111111";
const DEV_VOICE = "900000000000000001";
/** Other people in the fake guilds: they own the shared playlists and show up in the history. */
export const FAKE_AIKO = { id: "100000000000000002", name: "Aiko 愛子", avatarUrl: "https://cdn.discordapp.com/embed/avatars/1.png" };
export const FAKE_MARCUS = { id: "100000000000000003", name: "Marcus", avatarUrl: "https://cdn.discordapp.com/embed/avatars/2.png" };
const FAKE_PEOPLE = [FAKE_AIKO, FAKE_MARCUS];

const grpcError = (code: number, details: string) => Object.assign(new Error(details), { code, details });

/** Songs the fake search "finds". Short durations make end-of-track behaviour easy to see. */
const CATALOG: SearchHit[] = [
  { id: "c1", title: "Horimiya OP Full / 『Yoh Kamiyama - Iro Kousui』/【AMV Lyrics】", url: "https://example.test/c1", durationMs: 288_000, channel: "Anime Lyrics", thumbnailUrl: `https://i.ytimg.com/vi/c1/mqdefault.jpg` },
  { id: "c2", title: "【無職轉生】第二季 OP「Longman - Spiral」｜中日歌詞 AMV", url: "https://example.test/c2", durationMs: 231_000, channel: "動漫歌詞庫", thumbnailUrl: `https://i.ytimg.com/vi/c2/mqdefault.jpg` },
  { id: "c3", title: "祈りの唄", url: "https://example.test/c3", durationMs: 264_000, channel: "Official", thumbnailUrl: `https://i.ytimg.com/vi/c3/mqdefault.jpg` },
  { id: "c4", title: "Lofi Hip Hop Mix - Beats to Relax", url: "https://example.test/c4", durationMs: 45_000, channel: "Lofi Girl", thumbnailUrl: `https://i.ytimg.com/vi/c4/mqdefault.jpg` },
  { id: "c5", title: "Short test clip (20s)", url: "https://example.test/c5", durationMs: 20_000, channel: "Test", thumbnailUrl: `https://i.ytimg.com/vi/c5/mqdefault.jpg` },
  { id: "c6", title: "【作業用BGM】とても長い曲名のテスト — Extremely Long Track Title That Must Truncate Gracefully", url: "https://example.test/c6", durationMs: 3_723_000, channel: "Long", thumbnailUrl: `https://i.ytimg.com/vi/c6/mqdefault.jpg` },
  { id: "c7", title: "Lofi Hip Hop Radio - Study Beats", url: "https://example.test/c7", durationMs: 187_000, channel: "Lofi Girl", thumbnailUrl: `https://i.ytimg.com/vi/c7/mqdefault.jpg` },
  { id: "c8", title: "Lofi Jazz Cafe - Rainy Night", url: "https://example.test/c8", durationMs: 203_000, channel: "Chillhop Music", thumbnailUrl: `https://i.ytimg.com/vi/c8/mqdefault.jpg` },
  { id: "c9", title: "Lofi Anime Mix - Sleepy Afternoon", url: "https://example.test/c9", durationMs: 156_000, channel: "Anime Lyrics", thumbnailUrl: `https://i.ytimg.com/vi/c9/mqdefault.jpg` },
  { id: "c10", title: "Lofi Piano - Midnight Window", url: "https://example.test/c10", durationMs: 242_000, channel: "Chillhop Music", thumbnailUrl: `https://i.ytimg.com/vi/c10/mqdefault.jpg` },
  { id: "c11", title: "Lofi City Pop Drive", url: "https://example.test/c11", durationMs: 178_000, channel: "Lofi Girl", thumbnailUrl: "" },
  { id: "c12", title: "Lofi Sunrise (no artwork)", url: "https://example.test/c12", durationMs: 95_000, channel: "Test", thumbnailUrl: "" },
];

// FAKE_DEMO=1 (the README's demo media): a made-up name for c2 instead of the realistic, messy title the tests use.
if (process.env.FAKE_DEMO === "1") Object.assign(CATALOG[1]!, { title: "Spiral Lights", channel: "Midnight Echo" });

/**
 * Songs with clean metadata (yt-dlp's artist / track), so the quiz can name them: a link containing
 * "quiz-mix" resolves to all of them. Made-up artists and titles.
 */
const QUIZ_SONGS: [artist: string, track: string][] = [
  ["Neon Harbor", "Midnight Ferry"],
  ["Neon Harbor", "Glass Tide"],
  ["Paper Comets", "Orbiting Home"],
  ["Paper Comets", "Lantern Code"],
  ["Sora Lines", "Blue Hour Express"],
  ["Sora Lines", "Afterglow Signal"],
  ["晴天製造所", "午後的汽水"],
  ["晴天製造所", "風箏與鐵塔"],
  ["藍色夜行", "霓虹雨季"],
  ["藍色夜行", "末班車之後"],
  ["Velvet Static", "Copper Moon"],
  ["Velvet Static", "Satellite Hearts"],
  ["小島電台", "海風來信"],
  ["小島電台", "夏日座標"],
  ["The Quiet Arcade", "Pixel Rain"],
  ["The Quiet Arcade", "Continue?"],
  ["Mika Aster", "Starlit Window"],
  ["Mika Aster", "Silver Lining Waltz"],
  ["白晝旅人", "地圖以外"],
  ["白晝旅人", "迴轉壽司"],
  ["Lumen Drive", "Highway Bloom"],
  ["Lumen Drive", "Night Shift Radio"],
  ["木星合唱團", "第七顆衛星"],
  ["木星合唱團", "宇宙郵差"],
];
const QUIZ_CATALOG: (SearchHit & { artist: string; trackName: string })[] = QUIZ_SONGS.map(([artist, trackName], i) => ({
  id: `q${i + 1}`,
  title: `${artist} - ${trackName} (Official Audio)`,
  url: `https://example.test/quiz/q${i + 1}`,
  durationMs: 180_000 + i * 3_000,
  channel: `${artist} - Topic`,
  thumbnailUrl: `https://i.ytimg.com/vi/q${i + 1}/mqdefault.jpg`,
  artist,
  trackName,
}));

/**
 * Stand-in for the artwork proxy's upstream: instead of fetching from YouTube it draws a
 * gradient whose hue comes from the URL, so development and the browser tests exercise the whole
 * cover path (proxy route, pixel reading, recoloring) with distinct, predictable colors and no
 * network access.
 */
export async function fakeCover(url: URL): Promise<CoverImage | null> {
  // Hash the directory, not the file name, so the small and large variants of a cover share a hue.
  const scdn = url.hostname === "i.scdn.co";
  let hash = 0;
  for (const ch of (scdn ? url.pathname : url.pathname.replace(/[^/]+$/, "")).replace(/-(large|t\d+x\d+)\.jpg$/, "")) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  // The variants the proxy asks for with size=large are drawn bigger, so local testing shows the difference.
  const [w, h] = scdn ? [300, 300] : /(maxresdefault|hq720)\./.test(url.pathname) ? [1280, 720] : /-t500x500\./.test(url.pathname) ? [500, 500] : [320, 180];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 85% 55%)"/><stop offset="1" stop-color="hsl(${(hue + 55) % 360} 80% 35%)"/></linearGradient></defs>` +
    `<rect width="320" height="180" fill="url(#g)"/><circle cx="240" cy="60" r="44" fill="hsl(${(hue + 25) % 360} 90% 70%)" opacity="0.6"/></svg>`;
  return { body: Buffer.from(svg), type: "image/svg+xml" };
}

/**
 * Stand-in for the Spotify client: any Spotify link "resolves" to made-up tracks (a track gives one,
 * an album six, a playlist eight plus one skipped entry), so the console's Spotify flow can be
 * tried without credentials or network access.
 */
export const fakeSpotify: SpotifyClient = {
  async resolve(link, requestedBy) {
    const count = link.kind === "track" ? 1 : link.kind === "album" ? 6 : 8;
    const tracks: TrackInfo[] = [];
    for (let n = 1; n <= count; n++) {
      const t = toTrackInfo(
        {
          id: `${link.id}${n}`,
          name: link.kind === "track" ? "Fake Spotify Song" : `Fake Spotify Song ${n}`,
          duration_ms: 150_000 + n * 7_000,
          artists: [{ name: "Fake Artist" }, ...(n % 2 ? [{ name: "Guest" }] : [])],
          album: { images: [{ url: `https://i.scdn.co/image/fake${link.id}${link.kind === "playlist" ? n % 3 : 0}`, width: 300 }] },
        },
        requestedBy,
      );
      if (t) tracks.push(t);
    }
    const title = link.kind === "track" ? tracks[0]!.title : link.kind === "album" ? "Fake Album" : "Fake Playlist";
    return { kind: link.kind, title, tracks, skipped: link.kind === "playlist" ? 1 : 0 };
  },
  async trackCover(id) {
    return `https://i.scdn.co/image/fake${id}`;
  },
};

interface SimGuild {
  queue: TrackInfo[];
  current: TrackInfo | null;
  /** Position at `anchor` (ms); while playing the live position is `base + (now - anchor)`. */
  base: number;
  anchor: number;
  paused: boolean;
  loop: LoopMode;
  volume: number;
  nextId: number;
  /** Tracks that started since the bot joined, newest last (for Previous). */
  played: TrackInfo[];
}

/** A small, deterministic player: same semantics as the real server for the parts the UI shows. */
export class SimulatedMusic {
  private readonly guilds = new Map<string, SimGuild>();
  onEvent: (e: MusicEvent) => void = () => undefined;
  private seq = 1;
  private timer?: NodeJS.Timeout;

  constructor(private readonly now: () => number = Date.now) {}

  start(): void {
    this.timer ??= setInterval(() => this.checkEnds(), 500);
    this.timer.unref?.();
  }
  halt(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private g(guildId: string): SimGuild {
    let s = this.guilds.get(guildId);
    if (!s) this.guilds.set(guildId, (s = { queue: [], current: null, base: 0, anchor: 0, paused: false, loop: "LOOP_OFF", volume: 100, nextId: 1, played: [] }));
    return s;
  }
  private emit(guildId: string, kind: Partial<MusicEvent>): void {
    this.onEvent({ seq: this.seq++, guildId, ...kind });
  }
  private position(s: SimGuild): number {
    return s.current ? s.base + (s.paused ? 0 : this.now() - s.anchor) : 0;
  }
  private begin(guildId: string, s: SimGuild, startMs = 0): void {
    const next = s.queue.shift();
    s.base = startMs;
    s.anchor = this.now();
    s.paused = false;
    if (!next) {
      s.current = null;
      this.emit(guildId, { queueEmpty: {} });
      return;
    }
    // A track's own cue (quiz rounds) wins; like the real server, the cue fields are not echoed back.
    const track = { ...next };
    if (track.startPositionMs) s.base = track.startPositionMs;
    delete track.startPositionMs;
    delete track.skipLeadingSilence;
    delete track.openEarly;
    s.current = track;
    s.played.push(track);
    if (s.played.length > 50) s.played.shift();
    this.emit(guildId, { trackStarted: { track } });
  }
  private end(guildId: string, s: SimGuild, reason: "FINISHED" | "SKIPPED" | "STOPPED", startMs = 0): void {
    const done = s.current;
    if (!done) return;
    this.emit(guildId, { trackEnded: { track: done, reason } });
    if (s.loop === "LOOP_TRACK" && reason === "FINISHED") s.queue.unshift(done);
    else if (s.loop === "LOOP_QUEUE" && reason !== "STOPPED") s.queue.push(done);
    this.begin(guildId, s, startMs);
  }

  private checkEnds(): void {
    for (const [guildId, s] of this.guilds) {
      if (s.current && s.current.durationMs > 0 && this.position(s) >= s.current.durationMs) this.end(guildId, s, "FINISHED");
    }
  }

  // ---- the MusicApi subset the web server uses ----

  async getQueue(guildId: string): Promise<QueueSnapshot> {
    const s = this.g(guildId);
    return { current: s.current ?? undefined, upcoming: [...s.queue], paused: s.paused, positionMs: this.position(s), loopMode: s.loop, volume: s.volume };
  }

  /** Puts `tracks` (already given fresh ids) where `placement` says; returns the first track's position (0 = starts now). */
  private place(guildId: string, s: SimGuild, tracks: TrackInfo[], placement: Placement, startMs = 0): number {
    const wasIdle = !s.current;
    const before = s.queue.length;
    if (placement === "PLACEMENT_END") s.queue.push(...tracks);
    else s.queue.unshift(...tracks);
    if (wasIdle) this.begin(guildId, s, startMs);
    else if (placement === "PLACEMENT_NOW") this.end(guildId, s, "SKIPPED", startMs);
    else this.emit(guildId, { queueChanged: {} });
    if (wasIdle || placement === "PLACEMENT_NOW") return 0;
    return placement === "PLACEMENT_NEXT" ? 1 : before + 1;
  }

  async play(guildId: string, query: string, requestedBy: string, placement: Placement = "PLACEMENT_END") {
    const s = this.g(guildId);
    const hit = CATALOG.find((c) => c.url === query || c.title.toLowerCase() === query.toLowerCase());
    const found = hit ?? { id: `q${s.nextId}`, title: query.startsWith("http") ? `Link: ${query.slice(0, 60)}` : query, url: query.startsWith("http") ? query : "https://example.test/q", durationMs: 180_000, channel: "", thumbnailUrl: "" };
    const track: TrackInfo = { id: String(s.nextId++), title: found.title, url: found.url, durationMs: found.durationMs, requestedBy, thumbnailUrl: found.thumbnailUrl };
    const position = this.place(guildId, s, [track], placement);
    return { track, position, added: 1, skipped: 0, playlistTitle: "" };
  }

  async enqueueTracks(guildId: string, tracks: TrackInfo[], placement: Placement, playlistTitle: string, startPositionMs = 0) {
    const s = this.g(guildId);
    if (tracks.length === 0) throw grpcError(status.INVALID_ARGUMENT, "no tracks");
    const fresh = tracks.map((t) => ({ ...t, id: String(s.nextId++) }));
    const position = this.place(guildId, s, fresh, placement, startPositionMs);
    return { track: fresh[0]!, position, added: fresh.length, skipped: 0, playlistTitle };
  }

  async clearQueue(guildId: string) {
    const s = this.g(guildId);
    const cleared = s.queue;
    s.queue = [];
    if (cleared.length > 0) this.emit(guildId, { queueChanged: {} });
    return { cleared };
  }

  async playQueued(guildId: string, position: number) {
    const s = this.g(guildId);
    const [track] = position >= 1 ? s.queue.splice(position - 1, 1) : [];
    if (!track) throw grpcError(status.OUT_OF_RANGE, "no track at that position");
    s.queue.unshift(track);
    if (s.current) this.end(guildId, s, "SKIPPED");
    else this.begin(guildId, s);
    return { track };
  }

  async pause(guildId: string) {
    const s = this.g(guildId);
    if (!s.current) throw grpcError(status.FAILED_PRECONDITION, "nothing is playing");
    s.base = this.position(s);
    s.paused = true;
    this.emit(guildId, { stateChanged: { paused: true, loopMode: s.loop, volume: s.volume } });
  }
  async resume(guildId: string) {
    const s = this.g(guildId);
    if (!s.current) throw grpcError(status.FAILED_PRECONDITION, "nothing is playing");
    s.anchor = this.now();
    s.paused = false;
    this.emit(guildId, { stateChanged: { paused: false, loopMode: s.loop, volume: s.volume } });
  }
  async skip(guildId: string) {
    const s = this.g(guildId);
    const skipped = s.current ?? undefined;
    this.end(guildId, s, "SKIPPED");
    return { skipped };
  }
  /** Spotify-style previous (see proto): restart after 3 s or with no earlier track, else go back. */
  async previous(guildId: string): Promise<{ track?: TrackInfo; restarted: boolean }> {
    const s = this.g(guildId);
    const current = s.current;
    if (!current) throw grpcError(status.FAILED_PRECONDITION, "nothing is playing");
    if (this.position(s) > 3_000 || s.played.length < 2) {
      s.base = 0;
      s.anchor = this.now();
      this.emit(guildId, { stateChanged: { paused: s.paused, loopMode: s.loop, volume: s.volume } });
      return { track: current, restarted: true };
    }
    s.played.pop(); // the current track
    const prev = s.played.pop()!; // begin() records it again
    s.queue.unshift(prev, current);
    this.emit(guildId, { trackEnded: { track: current, reason: "SKIPPED" } });
    this.begin(guildId, s);
    return { track: prev, restarted: false };
  }
  /** The voice connection went away: the player disappears without any event (like LeaveVoice). */
  leave(guildId: string): void {
    this.guilds.delete(guildId);
  }
  async stop(guildId: string) {
    const s = this.g(guildId);
    s.queue = [];
    this.end(guildId, s, "STOPPED");
  }
  async shuffle(guildId: string) {
    const s = this.g(guildId);
    s.queue.sort(() => Math.random() - 0.5);
    this.emit(guildId, { queueChanged: {} });
  }
  async setLoop(guildId: string, mode: LoopMode) {
    const s = this.g(guildId);
    s.loop = mode;
    this.emit(guildId, { stateChanged: { paused: s.paused, loopMode: mode, volume: s.volume } });
  }
  async setVolume(guildId: string, volume: number) {
    const s = this.g(guildId);
    s.volume = volume;
    this.emit(guildId, { stateChanged: { paused: s.paused, loopMode: s.loop, volume } });
  }
  async seek(guildId: string, positionMs: number) {
    const s = this.g(guildId);
    if (!s.current) throw grpcError(status.FAILED_PRECONDITION, "nothing is playing");
    if (s.current.durationMs > 0 && positionMs >= s.current.durationMs) throw grpcError(status.OUT_OF_RANGE, "position is past the end of the track");
    s.base = positionMs;
    s.anchor = this.now();
    this.emit(guildId, { stateChanged: { paused: s.paused, loopMode: s.loop, volume: s.volume } }); // like the real server
  }
  async removeTrack(guildId: string, position: number) {
    const s = this.g(guildId);
    const [removed] = position >= 1 ? s.queue.splice(position - 1, 1) : [];
    if (!removed) throw grpcError(status.OUT_OF_RANGE, "no track at that position");
    this.emit(guildId, { queueChanged: {} });
    return { removed };
  }
  async moveTrack(guildId: string, from: number, to: number) {
    const s = this.g(guildId);
    const n = s.queue.length;
    if (!(from >= 1 && from <= n && to >= 1 && to <= n)) throw grpcError(status.OUT_OF_RANGE, "no track at that position");
    const [moved] = s.queue.splice(from - 1, 1);
    s.queue.splice(to - 1, 0, moved!);
    if (from !== to) this.emit(guildId, { queueChanged: {} });
    return { moved };
  }
  /**
   * `Resolve` stand-in. A playlist url (`list=` or `/sets/`) gives the first 8 catalog songs (at most
   * `limit`), with `skipped: 2` when the url contains "skip"; a url containing "quiz-mix" gives the quiz
   * songs; a url containing "nothing" finds nothing (NOT_FOUND); any other url is one song (a catalog
   * one when the url matches).
   */
  async resolve(url: string, limit = 100, _background = false): Promise<ResolveResult> {
    const asTrack = (c: SearchHit): TrackInfo => ({ id: "", title: c.title, url: c.url, durationMs: c.durationMs, requestedBy: "", thumbnailUrl: c.thumbnailUrl });
    if (!/^https?:\/\//.test(url)) throw grpcError(status.INVALID_ARGUMENT, "not a url");
    if (url.includes("nothing")) throw grpcError(status.NOT_FOUND, "nothing playable");
    if (url.includes("quiz-mix")) return { tracks: QUIZ_CATALOG.slice(0, limit).map(asTrack), playlistTitle: "Quiz Mix 猜歌精選", skipped: 0 };
    if (/[?&]list=|\/sets\//.test(url)) {
      return { tracks: CATALOG.slice(0, Math.min(limit, 8)).map(asTrack), playlistTitle: "Fake Playlist 假歌單", skipped: url.includes("skip") ? 2 : 0 };
    }
    const hit = CATALOG.find((c) => c.url === url);
    return { tracks: [asTrack(hit ?? { id: "r", title: `Link: ${url.slice(0, 60)}`, url, durationMs: 180_000, channel: "", thumbnailUrl: "" })], playlistTitle: "", skipped: 0 };
  }

  /** `Warm` stand-in: nothing to extract here. */
  async warm(_urls: string[]): Promise<void> {}

  /** `Prepare` stand-in: every http(s) url plays (a catalog song, with artist / track for quiz songs) unless it contains "nothing". */
  async prepare(urls: string[]): Promise<PreparedTrack[]> {
    if (urls.length > 25) throw grpcError(status.INVALID_ARGUMENT, "too many urls");
    return urls.map((url) => {
      if (!/^https?:\/\//.test(url) || url.includes("nothing")) return { url, playable: false };
      const quiz = QUIZ_CATALOG.find((c) => c.url === url);
      if (quiz) {
        const { title, durationMs, thumbnailUrl, channel, artist, trackName } = quiz;
        return { url, playable: true, track: { id: "", title, url, durationMs, requestedBy: "", thumbnailUrl, channel, artist, trackName } };
      }
      const hit = CATALOG.find((c) => c.url === url);
      const track: TrackInfo = hit
        ? { id: "", title: hit.title, url, durationMs: hit.durationMs, requestedBy: "", thumbnailUrl: hit.thumbnailUrl, channel: hit.channel }
        : { id: "", title: `Link: ${url.slice(0, 60)}`, url, durationMs: 180_000, requestedBy: "", thumbnailUrl: "" };
      return { url, playable: true, track };
    });
  }

  /** Related tracks: the catalog entries after the given one, wrapping around. */
  async related(url: string, limit = 10): Promise<SearchHit[]> {
    const at = CATALOG.findIndex((c) => c.url === url);
    if (at < 0) return [];
    return [...CATALOG.slice(at + 1), ...CATALOG.slice(0, at)].slice(0, limit);
  }
  async getSubtitles(_url: string): Promise<SubtitleTrack[]> {
    return [];
  }

  limits: MusicLimits = { maxQueue: 500, maxTrackDurationMs: 10_800_000, maxPlaylistTracks: 100 };
  readonly loudnorm = new Map<string, boolean>();

  async getInfo(): Promise<ServerInfo> {
    return { version: "0.0.0-fake", ytdlpVersion: "2099.01.01", limits: this.limits };
  }
  async setLimits(limits: MusicLimits) {
    this.limits = limits;
  }
  async setGuildOptions(guildId: string, loudnorm: boolean) {
    this.loudnorm.set(guildId, loudnorm);
  }

  async search(query: string, limit = 10): Promise<SearchHit[]> {
    if (query === "error") throw grpcError(status.UNAVAILABLE, "yt-dlp exploded");
    if (query === "none") return [];
    const q = query.toLowerCase();
    const hits = CATALOG.filter((c) => c.title.toLowerCase().includes(q) || c.channel.toLowerCase().includes(q));
    return (hits.length ? hits : CATALOG).slice(0, limit);
  }
}

export class FakeDirectory implements GuildDirectory {
  guilds: GuildSummary[] = [
    { id: DEV_GUILD, name: "Lab 實驗室", memberCount: 12 },
    { id: "222222222222222222", name: "遊戲同好會", memberCount: 340 },
  ];
  /** Dev switches (see /dev/perms): the Dev User has the DJ role / Manage Server, and this many other humans share the channel. */
  hasDjRole = false;
  manageGuild = true;
  otherHumans = 0;
  readonly roleList: GuildRole[] = [
    { id: "700000000000000001", name: "DJ", color: 0xe74c3c },
    { id: "700000000000000002", name: "管理員", color: 0x3498db },
    { id: "700000000000000003", name: "Members", color: 0 },
  ];
  /** "same": in the bot's channel; "idle": in voice, bot not; "other": different channel; "none": not in voice. */
  voice: "same" | "idle" | "other" | "none" = "idle";
  private botIn: string | null = null;

  botGuilds() {
    return this.guilds;
  }
  guild(id: string) {
    return this.guilds.find((g) => g.id === id) ?? null;
  }
  async isMember(guildId: string) {
    return this.guild(guildId) !== null;
  }
  async member(_guildId: string, userId: string): Promise<MemberSummary | null> {
    const dev = userId === DEV_USER.id;
    const person = FAKE_PEOPLE.find((p) => p.id === userId);
    return { id: userId, name: dev ? DEV_USER.name : (person?.name ?? `Member ${userId.slice(-3)}`), avatarUrl: person?.avatarUrl, roleIds: dev && this.hasDjRole ? [this.roleList[0]!.id] : [], manageGuild: dev && this.manageGuild };
  }
  async recentMember(guildId: string, userId: string) {
    return this.member(guildId, userId);
  }
  userChannelId() {
    return this.voice === "none" ? null : this.voice === "other" ? "900000000000000002" : DEV_VOICE;
  }
  botChannelId() {
    return this.voice === "same" ? DEV_VOICE : this.botIn;
  }
  botChannelName() {
    return this.botChannelId() !== null ? "音樂廳" : null;
  }
  botJoined(channelId: string | null) {
    this.botIn = channelId;
  }
  botChannelHumans() {
    const bot = this.botChannelId();
    if (bot === null) return [];
    const others = Array.from({ length: this.otherHumans }, (_, i) =>
      i < FAKE_PEOPLE.length ? FAKE_PEOPLE[i]!.id : `1000000000000001${String(i).padStart(2, "0")}`,
    );
    return this.userChannelId() === bot ? [DEV_USER.id, ...others] : others;
  }
  roles() {
    return this.roleList;
  }
  async leaveGuild(guildId: string) {
    this.guilds = this.guilds.filter((g) => g.id !== guildId);
  }
}

export const fakeOAuth: DiscordOAuth = {
  // Discord would show a consent screen here; the fake sends you straight back, signed in.
  authorizeUrl: (state) => `/auth/callback?code=dev&state=${state}`,
  exchangeCode: async () => "dev-token",
  fetchUser: async () => ({ id: DEV_USER.id, username: "dev", global_name: DEV_USER.name, avatar: null }),
  revoke: async () => undefined,
};

export interface FakeBackendOptions {
  port: number;
  host?: string;
  publicUrl: string;
  /** Built frontend to serve from the same origin (used by the smoke test). */
  staticDir?: string;
  voice?: FakeDirectory["voice"];
  /** Whether Spotify links "work" (default true); false makes the console report them as disabled. */
  spotify?: boolean;
  /** Whether lyrics "work" (default true); false makes the console report them as disabled. */
  lyrics?: boolean;
  /** How long a lyrics lookup takes (default 600 ms), to see the loading state. */
  lyricsDelayMs?: number;
  /** Whether the Dev User is an instance owner (default true), to try the admin page. */
  owner?: boolean;
  /** Shorter quiz phases (browser tests). */
  quizTimings?: Partial<QuizTimings>;
  log?: Logger;
}

/**
 * Demo playlists. The Dev User has "Lofi 收藏" (6 songs, the newest, so it lists first; shared to the
 * demo guild) and "動漫 OP" (4 songs, 2 without artwork). Aiko, another member, shares two playlists
 * there, and a few plays are in the guild's history (one song twice) for the home page.
 */
function seedPlaylists(db: Database): void {
  const pick = (...ids: string[]) =>
    ids.map((id) => CATALOG.find((c) => c.id === id)!).map((c) => ({ title: c.title, url: c.url, durationMs: c.durationMs, thumbnailUrl: c.thumbnailUrl, searchQuery: "" }));
  const limits = new Settings(db).getInstance().limits;
  const make = (owner: string, name: string, description: string, ids: string[], shareTo?: string) => {
    const made = db.playlists.create(owner, name, description, limits.maxPlaylists, { tracks: pick(...ids), maxSize: limits.maxPlaylistSize })!;
    if (shareTo) db.playlists.setShares(owner, made.playlist.id, [shareTo]);
  };
  make(DEV_USER.id, "動漫 OP", "動畫主題曲,含歌詞版。", ["c1", "c2", "c3", "c6"]);
  make(DEV_USER.id, "Lofi 收藏", "讀書和寫程式的時候聽。", ["c4", "c7", "c8", "c9", "c10", "c11"], DEV_GUILD);
  make(FAKE_AIKO.id, "Aiko 的通勤歌單", "電車上聽的日系歌。", ["c3", "c1", "c2", "c5"], DEV_GUILD);
  make(FAKE_AIKO.id, "深夜 Chill", "", ["c8", "c10", "c11", "c12", "c9"], DEV_GUILD);

  const now = Date.now();
  const plays: [string, string, number][] = [
    ["c4", DEV_USER.id, 50],
    ["c1", FAKE_AIKO.id, 40],
    ["c9", FAKE_MARCUS.id, 30],
    ["c1", DEV_USER.id, 20], // the same song again: the home page lists it once
    ["c7", FAKE_AIKO.id, 10],
  ];
  for (const [id, requestedBy, minutesAgo] of plays) {
    const c = CATALOG.find((x) => x.id === id)!;
    db.addHistory({ guildId: DEV_GUILD, title: c.title, url: c.url, durationMs: c.durationMs, thumbnailUrl: c.thumbnailUrl, requestedBy, playedAt: now - minutesAgo * 60_000 });
  }
}

/**
 * Chart data for the demo guild (docs/features/charts-and-history.md): [song, requester, plays, days ago of the newest, days between plays].
 * Every range has rows with ties; some plays are older than 7 and 30 days; autoplay plays
 * count for the song chart but not the requester chart.
 */
function seedPlays(db: Database): void {
  const now = Date.now();
  const DAY = 86_400_000;
  const A = FAKE_AIKO.id;
  const M = FAKE_MARCUS.id;
  const D = DEV_USER.id;
  const rows: [string, string, number, number, number][] = [
    // This week.
    ["c4", D, 5, 0.1, 0.3],
    ["c4", A, 3, 0.4, 0.5],
    ["c1", A, 4, 0.2, 0.6],
    ["c1", M, 2, 1.1, 1],
    ["c3", M, 3, 0.5, 0.8],
    ["c3", "autoplay", 2, 0.7, 1.5],
    ["c7", D, 3, 0.3, 0.9],
    ["c7", "autoplay", 2, 2, 1],
    ["c8", A, 4, 1.2, 0.7],
    ["c9", M, 3, 0.9, 1],
    ["c10", D, 3, 1.5, 1],
    ["c2", A, 2, 2.5, 1],
    ["c5", M, 1, 3, 0],
    ["c12", "autoplay", 1, 31, 0],
    ["c6", A, 1, 5, 0],
    // 8 to 29 days ago: only the month and all ranges see these.
    ["c2", A, 4, 9, 2],
    ["c6", M, 3, 10, 3],
    ["c8", D, 3, 12, 2],
    ["c12", M, 2, 20, 3],
    ["c3", "autoplay", 1, 15, 0],
    // Older than 30 days: only "all".
    ["c5", A, 4, 35, 5],
    ["c12", D, 3, 45, 6],
    ["c11", M, 2, 70, 10],
  ];
  for (const [id, requestedBy, count, daysAgo, gap] of rows) {
    const c = CATALOG.find((x) => x.id === id)!;
    for (let i = 0; i < count; i++) {
      const finished = i % 4 !== 3;
      db.addPlay({
        guildId: DEV_GUILD,
        url: c.url,
        title: c.title,
        thumbnailUrl: c.thumbnailUrl,
        durationMs: c.durationMs,
        requestedBy,
        playedAt: Math.round(now - (daysAgo + i * gap) * DAY),
        listenedMs: finished ? c.durationMs : Math.round(c.durationMs * 0.6),
      });
    }
  }
}

function seedFavorites(db: Database): void {
  const maxSize = new Settings(db).getInstance().limits.maxPlaylistSize;
  for (const id of ["c1", "c4", "c7"]) {
    const c = CATALOG.find((x) => x.id === id)!;
    db.favorites.add(DEV_USER.id, { title: c.title, url: c.url, durationMs: c.durationMs, thumbnailUrl: c.thumbnailUrl, searchQuery: "" }, maxSize);
  }
}

export async function startFakeBackend(opts: FakeBackendOptions) {
  const log = opts.log ?? pino({ level: "info" });
  const music = new SimulatedMusic();
  const directory = new FakeDirectory();
  if (opts.voice) directory.voice = opts.voice;
  const db = new Database(":memory:");
  const voice = {
    join: async (_g: string, channelId: string) => directory.botJoined(channelId),
    rejoin: async (_g: string, channelId: string) => directory.botJoined(channelId),
    leave: async (g: string) => {
      radio.stop(g);
      music.leave(g);
      directory.botJoined(null);
      hub.clearActivities(g);
    },
  };
  const settings = new Settings(db);
  seedPlaylists(db);
  seedPlays(db);
  seedFavorites(db);
  // The fake catalog is not on YouTube, so every url counts as one `Related` can answer for.
  // The example stations; their playlists resolve to the fake catalog, so every station plays it in its own order.
  const stations = loadStations(fileURLToPath(new URL("../../stations.example.json", import.meta.url)));
  const radio: Radio = new Radio({
    stations,
    store: db.radio,
    music,
    db,
    play: (req) => playForUser({ music, voice, log, saved, autoplay }, req),
    log,
    onChange: (g) => hub.refreshGuild(g),
  });
  const stationNames: StationNames = (id) => radio.station(id)?.name;
  const autoplay: Autoplay = new Autoplay({ music, db, settings, log, supports: () => true, radioOn: (g): boolean => radio.isOn(g) || quiz.isPlaying(g), onSuppress: (g): void => radio.stop(g) });
  const saved = new SavedQueue({ db, music, voice, botChannelId: () => directory.botChannelId(), humansIn: () => 1, onChange: (g) => hub.refreshGuild(g), defaultVolume: (g) => settings.getGuild(g).defaultVolume, log });
  const hub = new GuildHub(
    music,
    (g, snap) =>
      toWebState(
        g,
        snap,
        directory,
        "zh-TW",
        saved.resumableInfo(g),
        settings.getGuild(g).autoplay,
        [],
        radio.stationOf(g)?.id ?? null,
        stationNames,
      ),
    log,
    undefined,
    (g, webUserIds) => resolveListeners(g, directory, settings, webUserIds, "zh-TW"),
    () => directory.botChannelName(),
  );
  // The real quiz engine on the simulated player; the Dev User and the fake people in the bot's channel can play.
  const quiz: QuizEngine = createQuiz({
    music,
    saved,
    radio,
    stats: db.quiz,
    spotify: opts.spotify === false ? undefined : fakeSpotify,
    botChannelOf: () => directory.botChannelId(),
    userChannelOf: (_g, userId) => (directory.botChannelHumans().includes(userId) ? directory.botChannelId() : userId === DEV_USER.id ? directory.userChannelId() : null),
    humansIn: () => directory.botChannelHumans().length,
    locale: () => "zh-TW",
    webUrl: (g) => `${opts.publicUrl}/g/${g}/quiz`,
    onState: (g, state) => hub.quiz(g, state),
    notEnough: (g, questionType) => hub.notify(g, { kind: "quizNotEnough", questionType }),
    log,
    timings: opts.quizTimings,
  });
  const plays = new PlayCounter(db, log);
  music.onEvent = (e) => {
    // As in index.ts: quiz rounds are not plays (no history, charts or saved queue).
    const quizRound = (e.trackStarted ?? e.trackEnded ?? e.trackError)?.track.requestedBy === QUIZ_REQUESTER;
    quiz.onEvent(e);
    if (!quizRound) {
      recordHistory(db, e, log);
      plays.handle(e);
    }
    autoplay.onEvent(e);
    radio.onEvent(e);
    if (!quizRound) saved.onEvent(e);
    hub.onMusicEvent(e);
  };
  saved.start();
  music.start();
  hub.start();

  const app = await buildWebServer({
    publicUrl: opts.publicUrl,
    sessionSecret: "fake-backend-session-secret-0123456789abcdef",
    oauth: fakeOAuth,
    music,
    voice,
    directory,
    hub,
    log,
    undo: new ClearUndoStore(),
    db,
    saved,
    settings,
    ownerIds: opts.owner === false ? [] : [DEV_USER.id],
    autoplay,
    radio,
    quiz: {
      engine: quiz,
      loadSource: (spec, ctx) =>
        loadQuizSource({ db, directory, stations: () => stations, music, spotify: opts.spotify === false ? undefined : fakeSpotify }, spec, ctx),
      stats: db.quiz,
    },
    info: { botVersion: "0.0.0-fake", commandScope: "guild" },
    spotify: opts.spotify === false ? undefined : fakeSpotify,
    lyrics: opts.lyrics === false ? undefined : new FakeLyrics(opts.lyricsDelayMs),
    fetchCover: fakeCover,
    registerStatic: opts.staticDir ? async (a) => void (await registerStatic(a, opts.staticDir!)) : undefined,
  });
  // Dev-only switch to try the permission states live: /dev/voice?mode=same|idle|other|none
  app.get("/dev/voice", async (req, reply) => {
    const mode = (req.query as { mode?: string }).mode;
    if (mode !== "same" && mode !== "idle" && mode !== "other" && mode !== "none") return reply.code(400).send({ error: "mode must be same|idle|other|none" });
    directory.voice = mode;
    hub.pokeAccess(DEV_GUILD);
    return { voice: mode };
  });

  // Dev-only: who the Dev User is for the DJ rule and the settings page:
  // /dev/perms?manage=0|1&role=0|1&others=N (other humans in the bot's channel).
  app.get("/dev/perms", async (req) => {
    const q = req.query as { manage?: string; role?: string; others?: string };
    if (q.manage !== undefined) directory.manageGuild = q.manage === "1";
    if (q.role !== undefined) directory.hasDjRole = q.role === "1";
    if (q.others !== undefined) directory.otherHumans = Math.max(0, Math.min(20, Number(q.others) || 0));
    hub.pokeAccess(DEV_GUILD);
    return { manage: directory.manageGuild, role: directory.hasDjRole, others: directory.otherHumans };
  });

  // Dev-only: the bot leaves because nobody is listening; the queue stays resumable (web: "resume" card).
  app.get("/dev/alone", async () => {
    await saved.suspend(DEV_GUILD);
    music.leave(DEV_GUILD);
    directory.botJoined(null);
    hub.clearActivities(DEV_GUILD);
    hub.refreshGuild(DEV_GUILD);
    return { ok: true };
  });
  // Dev-only: the music server restarts. ?resume=auto also restores it at once (as if listeners were there).
  app.get("/dev/server-restart", async (req) => {
    await saved.save(DEV_GUILD);
    const lost = saved.markLost(new Set(), () => false);
    music.leave(DEV_GUILD);
    directory.botJoined(null);
    hub.clearActivities(DEV_GUILD);
    if ((req.query as { resume?: string }).resume === "auto") for (const g of lost) await saved.autoResume(g);
    hub.refreshGuild(DEV_GUILD);
    return { lost };
  });

  // Dev-only: seed & toggle FAKE_AIKO sharing her liked songs (c2, c5) to DEV_GUILD for E2E tests.
  app.get("/dev/shared-favorites", async (req) => {
    const on = (req.query as { shared?: string }).shared === "1";
    const maxSize = settings.getInstance().limits.maxPlaylistSize;
    if (on) {
      for (const id of ["c2", "c5"]) {
        const c = CATALOG.find((x) => x.id === id)!;
        db.favorites.add(FAKE_AIKO.id, { title: c.title, url: c.url, durationMs: c.durationMs, thumbnailUrl: c.thumbnailUrl, searchQuery: "" }, maxSize);
      }
      db.favorites.setShares(FAKE_AIKO.id, [DEV_GUILD]);
    } else {
      db.favorites.setShares(FAKE_AIKO.id, []);
    }
    return { shared: on, id: `fav:${FAKE_AIKO.id}` };
  });

  // Dev-only: emit a room activity event into DEV_GUILD for dev preview and Playwright E2E tests.
  app.get("/dev/activity", async (req, reply) => {
    const q = req.query as { kind?: string; actor?: string; title?: string; placement?: string; count?: string; restarted?: string };
    const validKinds = new Set(["join", "leave", "play", "skip", "previous", "like"]);
    const kind = (q.kind ?? "like") as "join" | "leave" | "play" | "skip" | "previous" | "like";
    if (!validKinds.has(kind)) return reply.code(400).send({ error: "invalid_kind" });
    const actor =
      q.actor === "aiko"
        ? FAKE_AIKO
        : q.actor === "marcus"
          ? FAKE_MARCUS
          : { id: DEV_USER.id, name: DEV_USER.name };
    const placement = q.placement === "next" || q.placement === "now" || q.placement === "end" ? q.placement : undefined;
    const countNum = q.count !== undefined ? Number(q.count) : NaN;
    const activity = hub.emitActivity(DEV_GUILD, {
      kind,
      actor,
      ...(q.title ? { title: q.title } : {}),
      ...(kind === "play" && placement ? { placement } : {}),
      ...(kind === "play" && Number.isInteger(countNum) && countNum > 1 ? { count: countNum } : {}),
      ...(kind === "previous" ? { restarted: q.restarted === "1" || q.restarted === "true" } : {}),
    });
    return { ok: true, activity };
  });

  // Dev-only: the quiz in DEV_GUILD. action=end ends any game; action=join makes Aiko join (she must be in the
  // bot's channel: /dev/perms?others=1); action=answer&choice=N makes her answer the round being played.
  app.get("/dev/quiz", async (req, reply) => {
    const q = req.query as { action?: string; choice?: string };
    if (q.action === "end") {
      await quiz.end(DEV_GUILD, "dev");
      return { ok: true };
    }
    if (q.action === "join") return quiz.join(DEV_GUILD, FAKE_AIKO);
    if (q.action === "answer") {
      const round = quiz.state(DEV_GUILD)?.round ?? 0;
      return quiz.answer(DEV_GUILD, FAKE_AIKO.id, round, Number(q.choice ?? 0));
    }
    return reply.code(400).send({ error: "action must be end|join|answer" });
  });

  await radio.tick(); // fill the station pools before the first viewer arrives
  await app.listen({ host: opts.host ?? "127.0.0.1", port: opts.port });
  return {
    app,
    music,
    directory,
    db,
    saved,
    settings,
    close: async () => {
      music.halt();
      saved.stop();
      hub.stop();
      await app.close();
    },
  };
}
