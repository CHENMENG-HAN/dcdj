import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import type { Logger } from "pino";

export interface TrackInfo {
  /** Stable while the track stays in the queue. */
  id: string;
  title: string;
  url: string;
  durationMs: number;
  requestedBy: string;
  /** Empty string when there is none. */
  thumbnailUrl: string;
  /**
   * Set while the track has not been matched to a playable source yet (a Spotify track): the
   * server searches this when the track nears the front of the queue. Empty or absent otherwise.
   */
  searchQuery?: string;
  /**
   * Song metadata for lyrics lookup; empty or absent when unknown. The server fills what is
   * missing from yt-dlp's info; values sent here (e.g. from Spotify) win.
   */
  artist?: string;
  trackName?: string;
  album?: string;
  /** Uploader / channel name. */
  channel?: string;
  /**
   * Where the track starts when it starts on its own (0 = the beginning). Cleared by the server once
   * it has started, together with `skipLeadingSilence` and `openEarly`.
   */
  startPositionMs?: number;
  /** Drop the silence at the start of the stream (from wherever it starts). */
  skipLeadingSilence?: boolean;
  /** Open it (paused) as soon as it is next in the queue, for callers that will skip to it. */
  openEarly?: boolean;
}

/** One `Prepare` result: whether the URL can play and, when it can, what it plays. */
export interface PreparedTrack {
  /** As requested. */
  url: string;
  playable: boolean;
  /** Set when playable; empty `id` and `requestedBy`, metadata from yt-dlp. */
  track?: TrackInfo;
}

export type Placement = "PLACEMENT_END" | "PLACEMENT_NEXT" | "PLACEMENT_NOW";

export interface SearchHit {
  id: string;
  title: string;
  url: string;
  durationMs: number;
  channel: string;
  thumbnailUrl: string;
}

export interface SubtitleTrack {
  lang: string;
  name: string;
  url: string;
  ext: string;
}

/** Limits the music server enforces (see `Limits` in the proto). */
export interface MusicLimits {
  maxQueue: number;
  maxTrackDurationMs: number;
  maxPlaylistTracks: number;
}

export interface ServerInfo {
  version: string;
  ytdlpVersion: string;
  limits?: MusicLimits;
}

export interface PlayResult {
  track: TrackInfo;
  /** 0 = starts now, otherwise 1-based queue position of `track`. */
  position: number;
  /** 1 for a single track, N for an expanded playlist. */
  added: number;
  /** Playlist entries dropped (unavailable, live, too long, queue full). */
  skipped: number;
  /** Empty string when the request was not a playlist. */
  playlistTitle: string;
}

/** What `Resolve` returns: playable tracks for a URL (no queueing). */
export interface ResolveResult {
  /** Empty `id` and `requestedBy`. */
  tracks: TrackInfo[];
  /** Set for playlist URLs; empty otherwise. */
  playlistTitle: string;
  /** Entries dropped (unavailable, live, too long). */
  skipped: number;
}

export type LoopMode = "LOOP_OFF" | "LOOP_TRACK" | "LOOP_QUEUE";

export interface QueueSnapshot {
  current?: TrackInfo;
  upcoming: TrackInfo[];
  paused: boolean;
  positionMs: number;
  loopMode: LoopMode;
  volume: number;
}

export interface GuildState {
  guildId: string;
  /** The music server currently holds a voice connection for this guild. */
  connected: boolean;
  snapshot: QueueSnapshot;
}

export interface ServerState {
  /** Random per server process; a change means the server restarted. */
  instanceId: string;
  lastSeq: number;
  guilds: GuildState[];
}

export interface StreamHooks {
  /** The event stream (re)connected: events may have been missed meanwhile. */
  onConnected?: () => void;
  /** A gap in event sequence numbers was observed. */
  onGap?: () => void;
}

export interface UpdateVoiceArgs {
  guildId: string;
  channelId: string;
  userId: string;
  sessionId: string;
  token: string;
  endpoint: string;
}

/**
 * `trackError.message` when YouTube refuses the music server as a bot: playback stopped with the
 * track kept first in the queue, and no yt-dlp lookups run for a while (music-server `BLOCKED_MESSAGE`).
 */
export const YOUTUBE_BLOCKED_MESSAGE = "youtube is temporarily blocking this server";

export interface MusicEvent {
  seq: number;
  guildId: string;
  trackStarted?: { track: TrackInfo };
  trackEnded?: { track: TrackInfo; reason: "FINISHED" | "SKIPPED" | "STOPPED" };
  trackError?: { track: TrackInfo; message: string };
  queueEmpty?: Record<string, never>;
  stateChanged?: { paused: boolean; loopMode: LoopMode; volume: number };
  /** The upcoming queue changed (tracks added, removed or reordered). */
  queueChanged?: Record<string, never>;
}

/** The subset of the music server the bot depends on (mockable in tests). */
export interface MusicApi {
  updateVoice(args: UpdateVoiceArgs): Promise<void>;
  leaveVoice(guildId: string): Promise<void>;
  play(guildId: string, query: string, requestedBy: string, placement?: Placement): Promise<PlayResult>;
  /** `startTimeoutMs` > 0 makes the tracks fail fast (see `EnqueueTracksRequest.start_timeout_ms`). */
  enqueueTracks(guildId: string, tracks: TrackInfo[], placement: Placement, playlistTitle: string, startPositionMs?: number, startTimeoutMs?: number): Promise<PlayResult>;
  clearQueue(guildId: string): Promise<{ cleared: TrackInfo[] }>;
  playQueued(guildId: string, position: number): Promise<{ track?: TrackInfo }>;
  pause(guildId: string): Promise<void>;
  resume(guildId: string): Promise<void>;
  skip(guildId: string): Promise<{ skipped?: TrackInfo }>;
  /** Spotify-style previous; `restarted` when the current track was restarted instead. */
  previous(guildId: string): Promise<{ track?: TrackInfo; restarted: boolean }>;
  stop(guildId: string): Promise<void>;
  getQueue(guildId: string): Promise<QueueSnapshot>;
  getState(): Promise<ServerState>;
  search(query: string, limit?: number): Promise<SearchHit[]>;
  /** Tracks behind a YouTube / SoundCloud URL without queueing them (at most `limit` for playlists). */
  resolve(url: string, limit?: number, background?: boolean): Promise<ResolveResult>;
  /** Have the server extract these single-track URLs ahead of time (background work, returns at once). */
  warm(urls: string[]): Promise<void>;
  /**
   * Extract these single-track URLs now (foreground, at most 25, 2 at a time) and report which can
   * play, in request order; their info is cached so a later start skips extraction.
   */
  prepare(urls: string[]): Promise<PreparedTrack[]>;
  /** Tracks related to a YouTube video (its Mix), for autoplay. Empty for other urls. */
  related(url: string, limit?: number): Promise<SearchHit[]>;
  /** Manual subtitle tracks for a YouTube video (empty for other urls). */
  getSubtitles(url: string): Promise<SubtitleTrack[]>;
  getInfo(): Promise<ServerInfo>;
  setLimits(limits: MusicLimits): Promise<void>;
  setGuildOptions(guildId: string, loudnorm: boolean): Promise<void>;
  setVolume(guildId: string, volume: number): Promise<void>;
  setLoop(guildId: string, mode: LoopMode): Promise<void>;
  shuffle(guildId: string): Promise<void>;
  removeTrack(guildId: string, position: number): Promise<{ removed?: TrackInfo }>;
  moveTrack(guildId: string, from: number, to: number): Promise<{ moved?: TrackInfo }>;
  seek(guildId: string, positionMs: number): Promise<void>;
}

type Unary<Req, Res> = (
  req: Req,
  md: grpc.Metadata,
  opts: grpc.CallOptions,
  cb: (err: grpc.ServiceError | null, res: Res) => void,
) => void;

const UNARY_DEADLINE_MS = 60_000;

export class MusicClient implements MusicApi {
  private readonly client: grpc.Client & Record<string, Unary<unknown, unknown>>;
  private readonly md: grpc.Metadata;
  private stopped = false;
  private eventCall?: grpc.ClientReadableStream<unknown>;

  constructor(
    addr: string,
    authToken: string,
    protoPath: string,
    private readonly log: Logger,
  ) {
    const def = protoLoader.loadSync(protoPath, {
      keepCase: false,
      longs: Number,
      enums: String,
      defaults: true,
      oneofs: true,
    });
    const pkg = grpc.loadPackageDefinition(def) as unknown as {
      dcdj: { music: { v1: { MusicService: grpc.ServiceClientConstructor } } };
    };
    this.client = new pkg.dcdj.music.v1.MusicService(
      addr,
      grpc.credentials.createInsecure(),
    ) as unknown as typeof this.client;
    this.md = new grpc.Metadata();
    this.md.set("authorization", `Bearer ${authToken}`);
  }

  private call<Req, Res>(method: string, req: Req): Promise<Res> {
    return new Promise((resolve, reject) => {
      const fn = this.client[method] as unknown as Unary<Req, Res>;
      fn.call(
        this.client,
        req,
        this.md,
        { deadline: Date.now() + UNARY_DEADLINE_MS },
        (err, res) => (err ? reject(err) : resolve(res)),
      );
    });
  }

  updateVoice(a: UpdateVoiceArgs) {
    return this.call<unknown, void>("UpdateVoice", {
      guildId: a.guildId,
      channelId: a.channelId,
      userId: a.userId,
      sessionId: a.sessionId,
      token: a.token,
      endpoint: a.endpoint,
    });
  }
  leaveVoice(guildId: string) {
    return this.call<unknown, void>("LeaveVoice", { guildId });
  }
  play(guildId: string, query: string, requestedBy: string, placement: Placement = "PLACEMENT_END") {
    return this.call<unknown, PlayResult>("Play", { guildId, query, requestedBy, placement });
  }
  enqueueTracks(guildId: string, tracks: TrackInfo[], placement: Placement, playlistTitle: string, startPositionMs = 0, startTimeoutMs = 0) {
    return this.call<unknown, PlayResult>("EnqueueTracks", { guildId, tracks, placement, playlistTitle, startPositionMs, startTimeoutMs });
  }
  clearQueue(guildId: string) {
    return this.call<unknown, { cleared: TrackInfo[] }>("ClearQueue", { guildId });
  }
  playQueued(guildId: string, position: number) {
    return this.call<unknown, { track?: TrackInfo }>("PlayQueued", { guildId, position });
  }
  pause(guildId: string) {
    return this.call<unknown, void>("Pause", { guildId });
  }
  resume(guildId: string) {
    return this.call<unknown, void>("Resume", { guildId });
  }
  skip(guildId: string) {
    return this.call<unknown, { skipped?: TrackInfo }>("Skip", { guildId });
  }
  previous(guildId: string) {
    return this.call<unknown, { track?: TrackInfo; restarted: boolean }>("Previous", { guildId });
  }
  stop(guildId: string) {
    return this.call<unknown, void>("Stop", { guildId });
  }
  getQueue(guildId: string) {
    return this.call<unknown, QueueSnapshot>("GetQueue", { guildId });
  }
  getState() {
    return this.call<unknown, ServerState>("GetState", {});
  }
  async search(query: string, limit = 5) {
    const res = await this.call<unknown, { results: SearchHit[] }>("Search", { query, limit });
    return res.results;
  }
  resolve(url: string, limit = 100, background = false) {
    return this.call<unknown, ResolveResult>("Resolve", { url, limit, background });
  }
  warm(urls: string[]) {
    return this.call<unknown, void>("Warm", { urls });
  }
  async prepare(urls: string[]) {
    const res = await this.call<unknown, { tracks: PreparedTrack[] }>("Prepare", { urls });
    return res.tracks;
  }
  async related(url: string, limit = 10) {
    const res = await this.call<unknown, { results: SearchHit[] }>("Related", { url, limit });
    return res.results;
  }
  async getSubtitles(url: string) {
    const res = await this.call<unknown, { tracks: SubtitleTrack[] }>("GetSubtitles", { url });
    return res.tracks;
  }
  getInfo() {
    return this.call<unknown, ServerInfo>("GetInfo", {});
  }
  setLimits(limits: MusicLimits) {
    return this.call<unknown, void>("SetLimits", limits);
  }
  setGuildOptions(guildId: string, loudnorm: boolean) {
    return this.call<unknown, void>("SetGuildOptions", { guildId, loudnorm });
  }
  setVolume(guildId: string, volume: number) {
    return this.call<unknown, void>("SetVolume", { guildId, volume });
  }
  setLoop(guildId: string, mode: LoopMode) {
    return this.call<unknown, void>("SetLoop", { guildId, mode });
  }
  shuffle(guildId: string) {
    return this.call<unknown, void>("Shuffle", { guildId });
  }
  removeTrack(guildId: string, position: number) {
    return this.call<unknown, { removed?: TrackInfo }>("RemoveTrack", { guildId, position });
  }
  moveTrack(guildId: string, from: number, to: number) {
    return this.call<unknown, { moved?: TrackInfo }>("MoveTrack", { guildId, from, to });
  }
  seek(guildId: string, positionMs: number) {
    return this.call<unknown, void>("Seek", { guildId, positionMs });
  }

  /** Subscribe to the event stream, reconnecting with backoff until `close()`. */
  subscribe(onEvent: (e: MusicEvent) => void, hooks: StreamHooks = {}): void {
    let backoff = 1000;
    let lastSeq = 0;
    const connect = () => {
      if (this.stopped) return;
      lastSeq = 0;
      const call = (this.client["Events"] as unknown as (
        req: unknown,
        md: grpc.Metadata,
      ) => grpc.ClientReadableStream<MusicEvent>).call(this.client, {}, this.md);
      this.eventCall = call;
      call.on("metadata", () => {
        backoff = 1000;
        hooks.onConnected?.();
      });
      call.on("data", (e: MusicEvent) => {
        backoff = 1000;
        if (lastSeq && e.seq !== lastSeq + 1) {
          this.log.warn({ lastSeq, seq: e.seq }, "event sequence gap");
          hooks.onGap?.();
        }
        lastSeq = e.seq;
        onEvent(e);
      });
      let retried = false; // "error" is followed by "end": reconnect only once per call
      const retry = (reason: string) => {
        if (this.stopped || retried) return;
        retried = true;
        this.log.warn({ reason, backoff }, "event stream closed, reconnecting");
        setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 10_000);
      };
      call.on("error", (err) => retry(err.message));
      call.on("end", () => retry("end"));
    };
    connect();
  }

  close(): void {
    this.stopped = true;
    this.eventCall?.cancel();
    this.client.close();
  }
}
