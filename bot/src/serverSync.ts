import type { Logger } from "pino";
import type { MusicApi } from "./musicClient.js";

interface VoiceLike {
  isJoining(guildId: string): boolean;
  dropLocal(guildId: string): void;
  /** Forget joined channels of guilds the music server does not hold. */
  reconcile?(connected: Set<string>): void;
}

interface NowPlayingLike {
  interrupted(guildId: string, resumable?: boolean): Promise<void>;
  resync(guilds: import("./musicClient.js").GuildState[]): Promise<void>;
}

interface SavedLike {
  adopt(guilds: import("./musicClient.js").GuildState[]): void;
  markLost(connected: Set<string>, isJoining: (guildId: string) => boolean): string[];
  canAutoResume(guildId: string): boolean;
  autoResume(guildId: string): Promise<boolean>;
}

/**
 * Reconciles the bot's view with the music server after the event stream (re)connects or a
 * sequence gap is seen. Covers server restarts (queue and voice connection lost) and bot
 * restarts (server kept playing).
 */
export class ServerSync {
  private instanceId?: string;
  /** The instance the settings were last pushed to successfully. */
  private pushedTo?: string;
  private running = false;

  constructor(
    private readonly music: Pick<MusicApi, "getState">,
    private readonly voice: VoiceLike,
    private readonly nowPlaying: NowPlayingLike,
    /** Guilds where Discord currently reports the bot in a voice channel. */
    private readonly listVoiceGuilds: () => string[],
    private readonly log: Logger,
    private readonly saved?: SavedLike,
    /**
     * The music server is a new process (or this is the first sync): push what it keeps only in
     * memory. Resolving `false` means it failed; the next sync tries again.
     */
    private readonly onNewInstance?: () => Promise<boolean | void>,
  ) {}

  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const state = await this.music.getState();
      if (this.instanceId && this.instanceId !== state.instanceId) {
        this.log.warn("music server restarted: queues and voice connections were lost");
      }
      this.instanceId = state.instanceId;
      if (this.pushedTo !== state.instanceId && this.onNewInstance) {
        try {
          if ((await this.onNewInstance()) !== false) this.pushedTo = state.instanceId;
        } catch (err) {
          this.log.warn({ err }, "could not push settings to the music server");
        }
      }

      const connected = new Set(state.guilds.filter((g) => g.connected).map((g) => g.guildId));
      // Queues the server lost become resumable; some of them come back by themselves below.
      const lost = new Set(this.saved?.markLost(connected, (g) => this.voice.isJoining(g)) ?? []);
      const resuming = new Set([...lost].filter((g) => this.saved!.canAutoResume(g)));

      for (const guildId of this.listVoiceGuilds()) {
        if (connected.has(guildId) || this.voice.isJoining(guildId)) continue;
        this.log.info({ guildId }, "in a voice channel the music server no longer holds; leaving it");
        // A guild about to be restored rejoins (leave + join) by itself; dropping now would race it.
        if (!resuming.has(guildId)) this.voice.dropLocal(guildId);
        await this.nowPlaying.interrupted(guildId, lost.has(guildId) && !resuming.has(guildId));
      }
      this.voice.reconcile?.(connected);
      await this.nowPlaying.resync(state.guilds);
      this.saved?.adopt(state.guilds);
      for (const guildId of resuming) await this.saved!.autoResume(guildId);
    } catch (err) {
      this.log.warn({ err }, "state sync failed");
    } finally {
      this.running = false;
    }
  }
}
