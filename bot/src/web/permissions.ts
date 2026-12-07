/**
 * Who may look at, and who may control, a guild's player from the web.
 *
 * - View: any member of the guild.
 * - Control: only a member who is in the SAME voice channel as the bot (the same rule the slash
 *   commands use). A member who is not in voice, or is in another channel, sees the page read-only.
 * Facts are read fresh on every request, so leaving the guild or the channel takes effect at once.
 */

export interface AccessFacts {
  isMember: boolean;
  /** Voice channel the user is in right now, if any. */
  userChannelId: string | null;
  /** Voice channel the bot is in right now, if any. */
  botChannelId: string | null;
}

/** Why controls are disabled; mirrors `ControlBlock` in the web UI (minus "disconnected", a client state). */
export type Block = "join-voice" | "other-channel" | null;

export type Access = { view: false } | { view: true; block: Block };

export function decideAccess(f: AccessFacts): Access {
  if (!f.isMember) return { view: false };
  if (!f.userChannelId) return { view: true, block: "join-voice" };
  // The bot is idle: the user's channel becomes the bot's on their next /play.
  if (!f.botChannelId) return { view: true, block: null };
  return { view: true, block: f.botChannelId === f.userChannelId ? null : "other-channel" };
}
