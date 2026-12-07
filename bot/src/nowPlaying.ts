import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type Client,
  EmbedBuilder,
  type TextBasedChannel,
} from "discord.js";
import type { Logger } from "pino";
import { formatDuration, isRadioRequester, type Locale, type Messages, messages, requesterLabel, resolveLocale } from "./messages.js";
import { type GuildState, type LoopMode, type MusicEvent, type TrackInfo, YOUTUBE_BLOCKED_MESSAGE } from "./musicClient.js";

export interface PlayerView {
  paused: boolean;
  loopMode: LoopMode;
  volume: number;
}

export const NP_PREFIX = "np:";
export type NpAction = "previous" | "toggle" | "skip" | "stop" | "loop";

const DEFAULT_VIEW: PlayerView = { paused: false, loopMode: "LOOP_OFF", volume: 100 };

export function progressBar(positionMs: number, durationMs: number, locale: Locale, width = 16): string {
  if (!durationMs) return formatDuration(positionMs, locale);
  const ratio = Math.min(1, Math.max(0, positionMs / durationMs));
  const marker = Math.min(width - 1, Math.floor(ratio * width));
  const bar = Array.from({ length: width }, (_, i) => (i === marker ? "🔘" : "▬")).join("");
  return `${bar}\n${formatDuration(positionMs, locale)} / ${formatDuration(durationMs, locale)}`;
}

export function renderEmbed(track: TrackInfo, view: PlayerView, locale: Locale, positionMs?: number): EmbedBuilder {
  const msg = messages(locale);
  const embed = new EmbedBuilder()
    .setTitle(view.paused ? `⏸️ ${msg.nowPlayingTitle}${msg.np.pausedSuffix}` : `▶️ ${msg.nowPlayingTitle}`)
    .setDescription(`[${track.title}](${track.url})`)
    .addFields(
      { name: msg.np.requestedBy, value: requesterLabel(msg, track.requestedBy), inline: true },
      { name: msg.np.loop, value: msg.loopLabel[view.loopMode], inline: true },
      { name: msg.np.volume, value: `${view.volume}%`, inline: true },
    );
  if (positionMs !== undefined) {
    embed.addFields({ name: msg.np.progress, value: progressBar(positionMs, track.durationMs, locale) });
  } else {
    embed.addFields({ name: msg.np.length, value: formatDuration(track.durationMs, locale), inline: true });
  }
  return embed;
}

export function renderButtons(view: PlayerView, locale: Locale, disabled = false): ActionRowBuilder<ButtonBuilder> {
  const msg = messages(locale);
  const button = (action: NpAction, label: string, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(NP_PREFIX + action).setLabel(label).setStyle(style).setDisabled(disabled);
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    button("previous", `⏮ ${msg.np.previous}`),
    button("toggle", view.paused ? `▶ ${msg.np.resume}` : `⏸ ${msg.np.pause}`, ButtonStyle.Primary),
    button("skip", `⏭ ${msg.np.skip}`),
    button("stop", `⏹ ${msg.np.stop}`, ButtonStyle.Danger),
    button("loop", `🔁 ${msg.loopLabel[view.loopMode]}`),
  );
}

export function nextLoopMode(mode: LoopMode): LoopMode {
  return mode === "LOOP_OFF" ? "LOOP_TRACK" : mode === "LOOP_TRACK" ? "LOOP_QUEUE" : "LOOP_OFF";
}

export interface Posted {
  channelId: string;
  messageId: string;
}

/** Keeps one live "Now Playing" message per guild, driven by the music server's events. */
export class NowPlaying {
  private readonly channels = new Map<string, string>();
  private readonly posted = new Map<string, Posted>();
  private readonly tracks = new Map<string, TrackInfo>();
  private readonly views = new Map<string, PlayerView>();

  constructor(
    private readonly client: Client,
    private readonly log: Logger,
  ) {}

  /** Remember where the last command was used; that is where the message is posted. */
  setChannel(guildId: string, channelId: string): void {
    this.channels.set(guildId, channelId);
  }

  async onEvent(e: MusicEvent): Promise<void> {
    const guildId = e.guildId;
    try {
      if (e.stateChanged) {
        this.views.set(guildId, { ...e.stateChanged });
        await this.refresh(guildId);
      } else if (e.trackStarted) {
        this.tracks.set(guildId, e.trackStarted.track);
        await this.post(guildId);
      } else if (e.trackError?.message === YOUTUBE_BLOCKED_MESSAGE) {
        await this.say(guildId, this.msgs(guildId).m.youtubeBlocked);
      } else if (e.trackError && !isRadioRequester(e.trackError.track.requestedBy)) {
        // The radio skips its own broken tracks quietly.
        await this.say(guildId, this.msgs(guildId).m.trackError(e.trackError.track));
      } else if (e.queueEmpty) {
        await this.finish(guildId);
      }
    } catch (err) {
      this.log.warn({ err, guildId }, "failed to update now playing message");
    }
  }

  /** The music server lost this guild's player (restart): freeze the message. */
  async interrupted(guildId: string, resumable = false): Promise<void> {
    const posted = this.posted.get(guildId);
    this.posted.delete(guildId);
    this.tracks.delete(guildId);
    if (!posted) return;
    try {
      const channel = await this.textChannel(posted.channelId);
      const message = await channel?.messages?.fetch(posted.messageId).catch(() => null);
      await message?.edit({ content: resumable ? this.msgs(guildId).m.playbackInterruptedSaved : this.msgs(guildId).m.playbackInterrupted, embeds: [], components: [] });
    } catch (err) {
      this.log.warn({ err, guildId }, "failed to mark now playing as interrupted");
    }
  }

  /** Reconcile with a server snapshot after a reconnect or a missed event. */
  async resync(guilds: GuildState[]): Promise<void> {
    const byGuild = new Map(guilds.map((g) => [g.guildId, g]));
    for (const guildId of [...this.posted.keys()]) {
      const snap = byGuild.get(guildId)?.snapshot;
      try {
        if (!snap?.current) {
          await this.finish(guildId);
          continue;
        }
        this.tracks.set(guildId, snap.current);
        this.views.set(guildId, { paused: snap.paused, loopMode: snap.loopMode, volume: snap.volume });
        await this.refresh(guildId);
      } catch (err) {
        this.log.warn({ err, guildId }, "failed to resync now playing message");
      }
    }
  }

  /** Post a short plain message in the guild's last-used text channel. */
  async notify(guildId: string, pick: (m: Messages) => string): Promise<void> {
    try {
      await this.say(guildId, pick(this.msgs(guildId).m));
    } catch (err) {
      this.log.warn({ err, guildId }, "failed to send notification");
    }
  }

  /** Channel-wide messages follow the server's preferred locale. */
  private msgs(guildId: string): { locale: Locale; m: Messages } {
    const locale = resolveLocale(this.client.guilds.cache.get(guildId)?.preferredLocale);
    return { locale, m: messages(locale) };
  }

  private view(guildId: string): PlayerView {
    return this.views.get(guildId) ?? DEFAULT_VIEW;
  }

  private async textChannel(channelId: string): Promise<TextBasedChannel | null> {
    const ch = await this.client.channels.fetch(channelId).catch(() => null);
    return ch?.isTextBased() ? ch : null;
  }

  private async post(guildId: string): Promise<void> {
    const channelId = this.channels.get(guildId);
    const track = this.tracks.get(guildId);
    if (!channelId || !track) return;
    const channel = await this.textChannel(channelId);
    if (!channel || !("send" in channel)) return;

    // Remove the previous message so the newest one stays at the bottom of the chat.
    const prev = this.posted.get(guildId);
    if (prev) await this.deleteMessage(prev);

    const { locale } = this.msgs(guildId);
    const view = { ...this.view(guildId), paused: false };
    this.views.set(guildId, view);
    const message = await channel.send({
      embeds: [renderEmbed(track, view, locale)],
      components: [renderButtons(view, locale)],
    });
    this.posted.set(guildId, { channelId, messageId: message.id });
  }

  private async refresh(guildId: string): Promise<void> {
    const posted = this.posted.get(guildId);
    const track = this.tracks.get(guildId);
    if (!posted || !track) return;
    const view = this.view(guildId);
    const channel = await this.textChannel(posted.channelId);
    const message = await channel?.messages?.fetch(posted.messageId).catch(() => null);
    const { locale } = this.msgs(guildId);
    await message?.edit({ embeds: [renderEmbed(track, view, locale)], components: [renderButtons(view, locale)] });
  }

  private async finish(guildId: string): Promise<void> {
    const posted = this.posted.get(guildId);
    this.posted.delete(guildId);
    this.tracks.delete(guildId);
    if (!posted) return;
    const channel = await this.textChannel(posted.channelId);
    const message = await channel?.messages?.fetch(posted.messageId).catch(() => null);
    await message?.edit({ content: this.msgs(guildId).m.playbackFinished, embeds: [], components: [] });
  }

  /** Post a plain message where Now Playing goes (the music quiz announcement); null when there is nowhere to post. */
  async postText(guildId: string, content: string): Promise<Posted | null> {
    const channelId = this.channels.get(guildId);
    const channel = channelId ? await this.textChannel(channelId) : null;
    if (!channelId || !channel || !("send" in channel)) return null;
    const sent = await channel.send(content);
    return { channelId, messageId: sent.id };
  }

  /** Replace the text of a message posted with `postText`. */
  async editText(p: Posted, content: string): Promise<void> {
    const channel = await this.textChannel(p.channelId);
    const message = await channel?.messages?.fetch(p.messageId).catch(() => null);
    await message?.edit({ content });
  }

  private async say(guildId: string, content: string): Promise<void> {
    const channelId = this.channels.get(guildId);
    const channel = channelId ? await this.textChannel(channelId) : null;
    if (channel && "send" in channel) await channel.send(content);
  }

  private async deleteMessage(p: Posted): Promise<void> {
    const channel = await this.textChannel(p.channelId);
    await channel?.messages?.delete(p.messageId).catch(() => undefined);
  }
}
