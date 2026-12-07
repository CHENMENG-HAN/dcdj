import type { Logger } from "pino";
import type { MusicApi } from "./musicClient.js";

interface GuildVoice {
  channelId?: string;
  sessionId?: string;
  token?: string;
  endpoint?: string;
}

interface Pending {
  channelId: string;
  resolve: () => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export interface RawPacket {
  t?: string | null;
  d?: Record<string, unknown>;
}

const JOIN_TIMEOUT_MS = 15_000;
const LEAVE_CONFIRM_TIMEOUT_MS = 3_000;

/**
 * Forwards VOICE_STATE_UPDATE / VOICE_SERVER_UPDATE to the music server, which owns the
 * actual voice connection. The bot only asks Discord (gateway op 4) to move its voice state.
 */
export class VoiceHandoff {
  private readonly guilds = new Map<string, GuildVoice>();
  private readonly pending = new Map<string, Pending>();
  private readonly leaveWaiters = new Map<string, () => void>();
  private readonly rejoining = new Set<string>();
  /** Channel the music server holds a connection in (credentials accepted), per guild. */
  private readonly joined = new Map<string, string>();

  constructor(
    private readonly botUserId: string,
    private readonly music: MusicApi,
    private readonly sendVoiceState: (guildId: string, channelId: string | null) => void,
    private readonly log: Logger,
  ) {}

  /** Join (or move to) a channel; resolves once the music server holds the connection. */
  join(guildId: string, channelId: string): Promise<void> {
    this.pending.get(guildId)?.reject(new Error("superseded by a newer join"));
    // A fresh join must wait for fresh credentials rather than reuse stale ones.
    this.guilds.set(guildId, { channelId });

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(guildId);
        reject(new Error("timed out waiting for Discord voice credentials"));
      }, JOIN_TIMEOUT_MS);
      this.pending.set(guildId, { channelId, resolve, reject, timer });
      this.sendVoiceState(guildId, channelId);
    });
  }

  /**
   * Re-establish the music server's connection while Discord still thinks the bot is in the
   * channel (e.g. the music server restarted). Joining the same channel again would produce no
   * new VOICE_SERVER_UPDATE, so disconnect first and wait for Discord to confirm.
   */
  async rejoin(guildId: string, channelId: string): Promise<void> {
    this.rejoining.add(guildId);
    try {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.leaveWaiters.delete(guildId);
          resolve();
        }, LEAVE_CONFIRM_TIMEOUT_MS);
        this.leaveWaiters.set(guildId, () => {
          clearTimeout(timer);
          resolve();
        });
        this.sendVoiceState(guildId, null);
      });
      await this.join(guildId, channelId);
    } finally {
      this.rejoining.delete(guildId);
    }
  }

  /**
   * The channel this bot last joined and handed to the music server, until it left, was
   * disconnected or the server lost the connection. A fallback for when Discord's cache is stale.
   */
  joinedChannel(guildId: string): string | null {
    return this.joined.get(guildId) ?? null;
  }

  /** The music server reports these guilds connected: forget joined channels of all others. */
  reconcile(connected: Set<string>): void {
    for (const g of [...this.joined.keys()]) if (!connected.has(g) && !this.isJoining(g)) this.joined.delete(g);
  }

  /** A join (or rejoin) for this guild is still waiting for Discord / the music server. */
  isJoining(guildId: string): boolean {
    return this.pending.has(guildId) || this.rejoining.has(guildId);
  }

  /**
   * Leave Discord's voice channel without telling the music server (it already lost the
   * connection, e.g. after a restart) so Discord and the server agree again.
   */
  dropLocal(guildId: string): void {
    this.guilds.delete(guildId);
    this.joined.delete(guildId);
    this.rejoining.delete(guildId);
    this.cancelPending(guildId, new Error("connection dropped"));
    this.sendVoiceState(guildId, null);
  }

  async leave(guildId: string): Promise<void> {
    this.guilds.delete(guildId);
    this.joined.delete(guildId);
    this.rejoining.delete(guildId);
    this.cancelPending(guildId, new Error("left voice"));
    this.sendVoiceState(guildId, null);
    await this.music.leaveVoice(guildId);
  }

  /** Feed every gateway dispatch packet here. */
  handleRaw(packet: RawPacket): void {
    if (packet.t === "VOICE_STATE_UPDATE") {
      const d = packet.d ?? {};
      if (d.user_id !== this.botUserId || typeof d.guild_id !== "string") return;
      this.onVoiceState(d.guild_id, (d.channel_id as string | null) ?? null, d.session_id as string);
    } else if (packet.t === "VOICE_SERVER_UPDATE") {
      const d = packet.d ?? {};
      if (typeof d.guild_id !== "string") return;
      this.onVoiceServer(d.guild_id, d.token as string, (d.endpoint as string | null) ?? null);
    }
  }

  private onVoiceState(guildId: string, channelId: string | null, sessionId: string): void {
    if (channelId === null) {
      this.joined.delete(guildId);
      const waiter = this.leaveWaiters.get(guildId);
      if (waiter) {
        // Expected disconnect as part of rejoin(): not a kick, don't tear anything down.
        this.leaveWaiters.delete(guildId);
        this.guilds.delete(guildId);
        waiter();
        return;
      }
      // Bot was disconnected (kicked, channel deleted, or our own leave).
      if (this.guilds.delete(guildId)) {
        this.log.info({ guildId }, "bot left voice, notifying music server");
        this.cancelPending(guildId, new Error("disconnected from voice"));
        this.music.leaveVoice(guildId).catch((e) => this.log.warn({ err: e }, "leaveVoice failed"));
      }
      return;
    }
    const g = this.guilds.get(guildId) ?? {};
    g.channelId = channelId;
    g.sessionId = sessionId;
    this.guilds.set(guildId, g);
    this.maybeForward(guildId);
  }

  private onVoiceServer(guildId: string, token: string, endpoint: string | null): void {
    if (!endpoint) {
      this.log.warn({ guildId }, "voice server unavailable (null endpoint)");
      return;
    }
    const g = this.guilds.get(guildId) ?? {};
    g.token = token;
    g.endpoint = endpoint;
    this.guilds.set(guildId, g);
    this.maybeForward(guildId);
  }

  private maybeForward(guildId: string): void {
    const g = this.guilds.get(guildId);
    if (!g?.channelId || !g.sessionId || !g.token || !g.endpoint) return;
    this.music
      .updateVoice({
        guildId,
        channelId: g.channelId,
        userId: this.botUserId,
        sessionId: g.sessionId,
        token: g.token,
        endpoint: g.endpoint,
      })
      .then(() => {
        // Only a connection the music server accepted counts; a kick in the meantime wins.
        if (this.guilds.get(guildId)?.channelId === g.channelId) this.joined.set(guildId, g.channelId!);
        const p = this.pending.get(guildId);
        if (p) {
          clearTimeout(p.timer);
          this.pending.delete(guildId);
          p.resolve();
        }
      })
      .catch((e: Error) => {
        this.log.warn({ guildId, err: e.message }, "UpdateVoice failed");
        this.cancelPending(guildId, e);
      });
  }

  private cancelPending(guildId: string, err: Error): void {
    const p = this.pending.get(guildId);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(guildId);
    p.reject(err);
  }
}
