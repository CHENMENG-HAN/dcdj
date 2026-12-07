/** Shared fakes for the web tests: no Discord, no gRPC, no network. */
import { status } from "@grpc/grpc-js";
import { pino, type Logger } from "pino";
import { vi } from "vitest";
import type { QueueSnapshot, ResolveResult, SearchHit, SubtitleTrack, TrackInfo } from "../musicClient.js";
import { Database } from "../database.js";
import { SavedQueue } from "../savedQueue.js";
import { Settings } from "../settings.js";
import { ClearUndoStore } from "../undoStore.js";
import type { DiscordOAuth, DiscordUser } from "./discordOAuth.js";
import type { GuildDirectory, GuildRole, GuildSummary, MemberSummary } from "./directory.js";
import { GuildHub, type HubOptions } from "./hub.js";
import { buildWebServer, type WebDeps } from "./server.js";
import { signToken, type Session } from "./session.js";
import type { WebPlayerState } from "./types.js";

export const SECRET = "s".repeat(48);
export const PUBLIC_URL = "https://dcdj.example.test";
export const GUILD = "111111111111111111";
export const OTHER_GUILD = "222222222222222222";
export const USER = "100000000000000001";
export const STRANGER = "100000000000000002";
export const VC_BOT = "900000000000000001";
export const VC_OTHER = "900000000000000002";
export const OWNER = "100000000000000009";
export const ROLE_DJ = "700000000000000001";
export const ROLE_MOD = "700000000000000002";

export class FakeDirectory implements GuildDirectory {
  guilds: GuildSummary[] = [
    { id: GUILD, name: "Lab" },
    { id: OTHER_GUILD, name: "Other" },
  ];
  members = new Map<string, Set<string>>([[GUILD, new Set([USER])]]);
  userChannels = new Map<string, string>();
  botChannels = new Map<string, string>();
  /** `${guild}:${user}` -> role ids. */
  roleIds = new Map<string, string[]>();
  /** `${guild}:${user}` entries that have Manage Server. */
  manage = new Set<string>();
  /** Non-bot members in the bot's voice channel, per guild. */
  botHumans = new Map<string, string[]>();
  guildRoles: GuildRole[] = [
    { id: ROLE_DJ, name: "DJ", color: 0xff0000 },
    { id: ROLE_MOD, name: "Mod", color: 0 },
  ];
  left: string[] = [];

  botGuilds() {
    return this.guilds;
  }
  guild(id: string) {
    return this.guilds.find((g) => g.id === id) ?? null;
  }
  async isMember(guildId: string, userId: string) {
    return this.members.get(guildId)?.has(userId) ?? false;
  }
  async member(guildId: string, userId: string): Promise<MemberSummary | null> {
    if (!(await this.isMember(guildId, userId))) return null;
    return { id: userId, name: `user-${userId.slice(-2)}`, roleIds: this.roleIds.get(`${guildId}:${userId}`) ?? [], manageGuild: this.manage.has(`${guildId}:${userId}`) };
  }
  async recentMember(guildId: string, userId: string) {
    return this.member(guildId, userId);
  }
  userChannelId(guildId: string, userId: string) {
    return this.userChannels.get(`${guildId}:${userId}`) ?? null;
  }
  botChannelId(guildId: string) {
    return this.botChannels.get(guildId) ?? null;
  }
  botChannelName(guildId: string) {
    return this.botChannelId(guildId) !== null ? "音樂廳" : null;
  }
  botChannelHumans(guildId: string) {
    return this.botHumans.get(guildId) ?? [];
  }
  roles() {
    return this.guildRoles;
  }
  async leaveGuild(guildId: string) {
    this.left.push(guildId);
    this.guilds = this.guilds.filter((g) => g.id !== guildId);
  }
}

export function fakeOAuth(): DiscordOAuth & { revoke: ReturnType<typeof vi.fn>; exchangeCode: ReturnType<typeof vi.fn> } {
  const user: DiscordUser = { id: USER, username: "mei", global_name: "Mei", avatar: "abc123" };
  return {
    authorizeUrl: (state: string) => `https://discord.test/authorize?state=${state}`,
    exchangeCode: vi.fn(async (code: string) => {
      if (code !== "good") throw new Error("token exchange failed: HTTP 400");
      return "access-token-secret";
    }),
    fetchUser: vi.fn(async () => user),
    revoke: vi.fn(async () => undefined),
  };
}

export const idleSnapshot: QueueSnapshot = { upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 };

export function fakeMusic() {
  const track = { id: "7", title: "Song", url: "https://y/1", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" };
  return {
    play: vi.fn(async (..._args: unknown[]) => ({ track, position: 0, added: 1, skipped: 0, playlistTitle: "" })),
    enqueueTracks: vi.fn(async (_guildId: string, tracks: TrackInfo[], _placement: string, playlistTitle: string) => ({ track: tracks[0] ?? track, position: 1, added: tracks.length, skipped: 0, playlistTitle })),
    clearQueue: vi.fn(async (): Promise<{ cleared: TrackInfo[] }> => ({ cleared: [] })),
    playQueued: vi.fn(async (_guildId: string, _position: number): Promise<{ track?: TrackInfo }> => ({ track })),
    pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    skip: vi.fn(async () => ({ skipped: track })),
    previous: vi.fn(async (_guildId: string): Promise<{ track?: TrackInfo; restarted: boolean }> => ({ track, restarted: false })),
    stop: vi.fn(async () => undefined),
    shuffle: vi.fn(async () => undefined),
    setLoop: vi.fn(async () => undefined),
    setVolume: vi.fn(async () => undefined),
    seek: vi.fn(async () => undefined),
    removeTrack: vi.fn(async (_guildId: string, _position: number) => ({ removed: track })),
    moveTrack: vi.fn(async (_guildId: string, _from: number, _to: number) => ({ moved: track })),
    search: vi.fn(async () => [{ id: "s1", title: "Result", url: "https://y/2", durationMs: 2000, channel: "Ch", thumbnailUrl: "" }]),
    resolve: vi.fn(async (_url: string, _limit?: number): Promise<ResolveResult> => ({ tracks: [{ id: "", title: "Resolved", url: "https://y/r1", durationMs: 1000, requestedBy: "", thumbnailUrl: "" }], playlistTitle: "", skipped: 0 })),
    getQueue: vi.fn(async (): Promise<QueueSnapshot> => idleSnapshot),
    getInfo: vi.fn(async () => ({ version: "9.9.9", ytdlpVersion: "2099.01.01", limits: { maxQueue: 500, maxTrackDurationMs: 10_800_000, maxPlaylistTracks: 100 } })),
    setLimits: vi.fn(async (_limits: unknown) => undefined),
    setGuildOptions: vi.fn(async (_guildId: string, _loudnorm: boolean) => undefined),
    related: vi.fn(async (_url: string, _limit?: number): Promise<SearchHit[]> => []),
    getSubtitles: vi.fn(async (_url: string): Promise<SubtitleTrack[]> => []),
  };
}

export const grpcError = (code: number, details: string) => Object.assign(new Error(details), { code, details });
export const grpc = { NOT_FOUND: status.NOT_FOUND, UNAVAILABLE: status.UNAVAILABLE };

export const idleState: WebPlayerState = { current: null, positionMs: 0, paused: false, loop: "off", volume: 100, autoplay: false, queue: [], listeners: [], resumable: null };

export async function makeServer(over: Partial<WebDeps> & { hubOptions?: HubOptions; log?: Logger } = {}) {
  const directory = new FakeDirectory();
  const music = fakeMusic();
  const oauth = fakeOAuth();
  const voice = { join: vi.fn(async () => undefined), rejoin: vi.fn(async () => undefined), leave: vi.fn(async () => undefined) };
  const log = over.log ?? pino({ level: "silent" });
  const db = new Database(":memory:");
  const settings = new Settings(db);
  const saved = new SavedQueue({ db, music, voice, botChannelId: (g) => directory.botChannels.get(g) ?? null, humansIn: () => 1, onChange: () => undefined, defaultVolume: (g) => settings.getGuild(g).defaultVolume, log });
  const autoplay = { suppress: vi.fn((_guildId: string) => undefined), userAdded: vi.fn((_guildId: string) => undefined), maybe: vi.fn(async (_guildId: string) => undefined) };
  const hub = new GuildHub(music, async () => idleState, log, over.hubOptions, undefined, (g) => directory.botChannelName(g));
  const deps: WebDeps = {
    publicUrl: PUBLIC_URL,
    sessionSecret: SECRET,
    oauth,
    music,
    voice,
    directory,
    hub,
    log,
    undo: new ClearUndoStore(),
    db,
    saved,
    settings,
    ownerIds: [OWNER],
    autoplay,
    info: { botVersion: "1.2.3", commandScope: "guild" },
    ...over,
  };
  const app = await buildWebServer(deps);
  return { app, directory, music, oauth, voice, hub, deps, db, saved, settings, autoplay };
}

export function sessionCookie(over: Partial<Session> = {}): string {
  const s: Session = { uid: USER, name: "Mei", exp: Math.floor(Date.now() / 1000) + 3600, ...over };
  return `dcdj_session=${signToken(s, SECRET)}`;
}

export const POST_HEADERS = (cookie = sessionCookie()) => ({ cookie, origin: PUBLIC_URL, "content-type": "application/json" });
