import { PermissionFlagsBits, type Client } from "discord.js";
import { botVoiceChannel } from "../botVoice.js";

export interface GuildSummary {
  id: string;
  name: string;
  iconUrl?: string;
  memberCount?: number;
}

export interface MemberSummary {
  id: string;
  name: string;
  avatarUrl?: string;
  /** Ids of the roles the member has (@everyone excluded). */
  roleIds?: string[];
  /** Has the Manage Server permission (owners and administrators included). */
  manageGuild?: boolean;
}

/** A role the DJ setting can point at. */
export interface GuildRole {
  id: string;
  name: string;
  color: number;
}

/**
 * Everything the web layer needs to know about Discord, behind an interface so the rules
 * (membership, voice channel) can be tested with a fake and the discord.js details stay here.
 */
export interface GuildDirectory {
  botGuilds(): GuildSummary[];
  guild(guildId: string): GuildSummary | null;
  isMember(guildId: string, userId: string): Promise<boolean>;
  member(guildId: string, userId: string): Promise<MemberSummary | null>;
  /** Like `member`, but an answer may be up to 10 minutes old: for filtering lists, not for access decisions. */
  recentMember(guildId: string, userId: string): Promise<MemberSummary | null>;
  userChannelId(guildId: string, userId: string): string | null;
  botChannelId(guildId: string): string | null;
  /** Name of the voice channel the bot is in, or null when idle. */
  botChannelName?(guildId: string): string | null;
  /** Ids of the non-bot members in the bot's voice channel; empty when the bot is not in one. */
  botChannelHumans(guildId: string): string[];
  /** Roles of the guild, highest first, without @everyone and bot-managed roles. */
  roles(guildId: string): GuildRole[];
  /** The bot leaves the guild. */
  leaveGuild(guildId: string): Promise<void>;
}

const HIT_TTL_MS = 60_000;
const MISS_TTL_MS = 30_000;
const RECENT_TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 5_000;

interface Cached {
  member: MemberSummary | null;
  at: number;
}

/** discord.js-backed directory. Membership lookups use the REST API (no privileged intent) and are cached briefly. */
export class DiscordDirectory implements GuildDirectory {
  private readonly cache = new Map<string, Cached>();
  private readonly inflight = new Map<string, Promise<MemberSummary | null>>();
  private readonly recent = new Map<string, Cached>();

  constructor(
    private readonly client: Client,
    private readonly now: () => number = Date.now,
    /** The channel the bot itself last joined; used while Discord's cache has no voice state for it. */
    private readonly joinedChannel: (guildId: string) => string | null = () => null,
  ) {}

  botGuilds(): GuildSummary[] {
    return [...this.client.guilds.cache.values()].map((g) => this.summary(g.id)!).filter(Boolean);
  }

  guild(guildId: string): GuildSummary | null {
    return this.summary(guildId);
  }

  private summary(guildId: string): GuildSummary | null {
    const g = this.client.guilds.cache.get(guildId);
    if (!g) return null;
    return { id: g.id, name: g.name, iconUrl: g.iconURL({ size: 64 }) ?? undefined, memberCount: g.memberCount };
  }

  async isMember(guildId: string, userId: string): Promise<boolean> {
    return (await this.member(guildId, userId)) !== null;
  }

  async member(guildId: string, userId: string): Promise<MemberSummary | null> {
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) return null;

    const key = `${guildId}:${userId}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < (hit.member ? HIT_TTL_MS : MISS_TTL_MS)) return hit.member;

    // Collapse concurrent lookups for the same member into one REST call.
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = guild.members
        .fetch(userId)
        .then((m): MemberSummary | null => ({
          id: m.id,
          name: m.displayName,
          avatarUrl: m.displayAvatarURL({ size: 64 }),
          roleIds: [...m.roles.cache.keys()].filter((id) => id !== guildId),
          manageGuild: m.permissions.has(PermissionFlagsBits.ManageGuild),
        }))
        .catch(() => null) // 404 (not a member) and transient errors both mean "no access right now"
        .then((member) => {
          if (this.cache.size >= MAX_ENTRIES) this.cache.clear();
          this.cache.set(key, { member, at: this.now() });
          this.inflight.delete(key);
          return member;
        });
      this.inflight.set(key, pending);
    }
    return pending;
  }

  async recentMember(guildId: string, userId: string): Promise<MemberSummary | null> {
    const key = `${guildId}:${userId}`;
    const hit = this.recent.get(key);
    if (hit && this.now() - hit.at < RECENT_TTL_MS) return hit.member;
    const member = await this.member(guildId, userId);
    if (this.recent.size >= MAX_ENTRIES) this.recent.clear();
    this.recent.set(key, { member, at: this.now() });
    return member;
  }

  userChannelId(guildId: string, userId: string): string | null {
    return this.client.guilds.cache.get(guildId)?.voiceStates.cache.get(userId)?.channelId ?? null;
  }

  botChannelId(guildId: string): string | null {
    const guild = this.client.guilds.cache.get(guildId);
    return guild ? botVoiceChannel(guild, this.joinedChannel(guildId)) : null;
  }

  botChannelName(guildId: string): string | null {
    const channelId = this.botChannelId(guildId);
    const channel = channelId ? this.client.guilds.cache.get(guildId)?.channels.cache.get(channelId) : undefined;
    return channel?.isVoiceBased() ? channel.name : null;
  }

  botChannelHumans(guildId: string): string[] {
    const channelId = this.botChannelId(guildId);
    const channel = channelId ? this.client.guilds.cache.get(guildId)?.channels.cache.get(channelId) : undefined;
    return channel?.isVoiceBased() ? [...channel.members.values()].filter((m) => !m.user.bot).map((m) => m.id) : [];
  }

  roles(guildId: string): GuildRole[] {
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) return [];
    return [...guild.roles.cache.values()]
      .filter((r) => r.id !== guild.id && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name, color: r.color }));
  }

  async leaveGuild(guildId: string): Promise<void> {
    await this.client.guilds.cache.get(guildId)?.leave();
  }
}
