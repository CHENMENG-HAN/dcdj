import type { Logger } from "pino";
import type { MusicApi } from "./musicClient.js";
import { toMusicLimits, type Settings } from "./settings.js";

/** Pushes the stored settings the music server must know about (it keeps them in memory only). */
export class SettingsSync {
  constructor(
    private readonly music: Pick<MusicApi, "setLimits" | "setGuildOptions">,
    private readonly settings: Pick<Settings, "getInstance" | "loudnormGuilds">,
    private readonly log: Logger,
  ) {}

  /** The instance limits. Returns false (and logs) when the server could not be reached. */
  async pushLimits(): Promise<boolean> {
    try {
      await this.music.setLimits(toMusicLimits(this.settings.getInstance().limits));
      return true;
    } catch (err) {
      this.log.warn({ err }, "could not push limits to the music server");
      return false;
    }
  }

  async pushLoudnorm(guildId: string, on: boolean): Promise<boolean> {
    try {
      await this.music.setGuildOptions(guildId, on);
      return true;
    } catch (err) {
      this.log.warn({ err, guildId }, "could not push guild options to the music server");
      return false;
    }
  }

  /** After the music server (re)started: limits, and loudnorm for every guild that has it on. */
  async pushAll(): Promise<boolean> {
    let ok = await this.pushLimits();
    for (const guildId of this.settings.loudnormGuilds()) ok = (await this.pushLoudnorm(guildId, true)) && ok;
    return ok;
  }
}
