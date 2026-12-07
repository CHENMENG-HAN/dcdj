export type IdleReason = "idle" | "alone";

/**
 * Leaves the voice channel when the bot has had nothing to play ("idle") or has been the only
 * one in the channel ("alone") for `delayMs`. Timers are per guild and per reason.
 */
export class IdleLeave {
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly leave: (guildId: string, reason: IdleReason) => Promise<void> | void,
    /** Per guild, read when a timer starts. */
    private readonly delayMs: number | ((guildId: string) => number),
  ) {}

  private key(guildId: string, reason: IdleReason): string {
    return `${guildId}:${reason}`;
  }

  /** Start the timer unless it is already running (so repeated signals don't extend it). */
  start(guildId: string, reason: IdleReason): void {
    const key = this.key(guildId, reason);
    if (this.timers.has(key)) return;
    this.timers.set(
      key,
      setTimeout(() => {
        this.cancelAll(guildId);
        void this.leave(guildId, reason);
      }, typeof this.delayMs === "function" ? this.delayMs(guildId) : this.delayMs),
    );
  }

  cancel(guildId: string, reason: IdleReason): void {
    const key = this.key(guildId, reason);
    const t = this.timers.get(key);
    if (t) clearTimeout(t);
    this.timers.delete(key);
  }

  cancelAll(guildId: string): void {
    this.cancel(guildId, "idle");
    this.cancel(guildId, "alone");
  }
}
