import type { Database } from "./database.js";
import type { MusicLimits } from "./musicClient.js";

/** Allowed ranges (the music server's `Limits` ranges for the limits). */
export const RANGES = {
  maxQueue: { min: 1, max: 5000 },
  maxTrackMinutes: { min: 1, max: 1440 },
  maxPlaylistTracks: { min: 1, max: 1000 },
  /** Bot-only: playlists per user, and tracks per playlist. */
  maxPlaylists: { min: 1, max: 1000 },
  maxPlaylistSize: { min: 1, max: 5000 },
  idleLeaveSeconds: { min: 60, max: 3600 },
  defaultVolume: { min: 0, max: 150 },
} as const;

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
export const PREF_LOCALES = ["system", "en", "zh-TW"] as const;
export type PrefLocale = (typeof PREF_LOCALES)[number];

export const FX_STYLES = ["classic", "soft", "aurora", "neon", "film", "liquid"] as const;
export type FxStyle = (typeof FX_STYLES)[number];

export const HOME_SECTIONS = ["radio", "favorites", "shared", "mine", "charts", "recent"] as const;
export type HomeSectionId = (typeof HOME_SECTIONS)[number];

/** A full permutation of HOME_SECTIONS: `order` first (dropping any retired sections), then missing ones in default order. */
export function completeHomeOrder(order: readonly HomeSectionId[]): HomeSectionId[] {
  const valid = order.filter((s) => (HOME_SECTIONS as readonly string[]).includes(s));
  return [...valid, ...HOME_SECTIONS.filter((s) => !valid.includes(s))];
}

/** Per Discord user, across servers. */
export interface UserPrefs {
  theme: Theme;
  locale: PrefLocale;
  upNextOpen: boolean;
  /** Full-screen background style (web/DESIGN.md "Full-screen background effects"). */
  fxStyle: FxStyle;
  /** 0..100. */
  fxIntensity: number;
  /** 0..300; 100 is 1x. */
  fxSpeed: number;
  /** Order of the home page's rows (M19). Always a permutation of HOME_SECTIONS. */
  homeOrder: HomeSectionId[];
  /** Rows the user chose to hide on the home page (M19). Subset of HOME_SECTIONS, no duplicates. */
  homeHidden: HomeSectionId[];
  /** Whether liking a track shares a room activity item when in the bot's voice channel. */
  shareLikeActivity: boolean;
}

export const DEFAULT_PREFS: UserPrefs = {
  theme: "system",
  locale: "system",
  upNextOpen: false,
  fxStyle: "classic",
  fxIntensity: 80,
  fxSpeed: 100,
  homeOrder: [...HOME_SECTIONS],
  homeHidden: [],
  shareLikeActivity: true,
};

/** Per guild; editable by members with the Manage Server permission. */
export interface GuildSettings {
  djEnabled: boolean;
  djRoleId: string | null;
  autoplay: boolean;
  /** 0..150. */
  defaultVolume: number;
  /** 60..3600. */
  idleLeaveSeconds: number;
  loudnorm: boolean;
  /** Show the requester ranking on the charts page (docs/features/charts-and-history.md). */
  showRequesterChart: boolean;
}

export interface InstanceLimits {
  maxQueue: number;
  maxTrackMinutes: number;
  maxPlaylistTracks: number;
  /** Bot-only (never sent to the music server): user playlists per person. */
  maxPlaylists: number;
  /** Bot-only: songs in one user playlist. */
  maxPlaylistSize: number;
}

export interface InstanceDefaults {
  idleLeaveSeconds: number;
  defaultVolume: number;
}

/** Deployer-wide settings. The environment gives the initial values; edits are stored in SQLite. */
export interface InstanceSettings {
  limits: InstanceLimits;
  defaults: InstanceDefaults;
}

export const FALLBACK_INSTANCE: InstanceSettings = {
  limits: { maxQueue: 500, maxTrackMinutes: 180, maxPlaylistTracks: 100, maxPlaylists: 100, maxPlaylistSize: 1000 },
  defaults: { idleLeaveSeconds: 300, defaultVolume: 100 },
};

/** The `Limits` message the music server takes (the bot-only playlist limits stay here). */
export function toMusicLimits(l: InstanceLimits): MusicLimits {
  return { maxQueue: l.maxQueue, maxTrackDurationMs: l.maxTrackMinutes * 60_000, maxPlaylistTracks: l.maxPlaylistTracks };
}

const LIMIT_KEYS = ["maxQueue", "maxTrackMinutes", "maxPlaylistTracks", "maxPlaylists", "maxPlaylistSize"] as const;
const DEFAULT_KEYS = ["idleLeaveSeconds", "defaultVolume"] as const;

const inRange = (key: keyof typeof RANGES, n: unknown): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= RANGES[key].min && n <= RANGES[key].max;

export class SettingsError extends Error {}

/**
 * User prefs, guild settings and instance settings, with defaults filled in. Everything a caller
 * writes is validated here too (the HTTP layer validates the shape first).
 */
export class Settings {
  constructor(
    private readonly db: Pick<Database, "getUserPrefs" | "setUserPrefs" | "getGuildSettings" | "setGuildSettings" | "getInstanceValues" | "setInstanceValues" | "listLoudnormGuilds">,
    /** Initial instance values from the environment (used until edited). */
    private readonly initial: InstanceSettings = FALLBACK_INSTANCE,
  ) {}

  // ---------------- user prefs ----------------

  getUserPrefs(userId: string): UserPrefs {
    const stored = this.db.getUserPrefs(userId);
    return {
      ...DEFAULT_PREFS,
      ...stored,
      homeOrder: stored.homeOrder ? completeHomeOrder(stored.homeOrder) : [...DEFAULT_PREFS.homeOrder],
      homeHidden: stored.homeHidden ? stored.homeHidden.filter((s) => (HOME_SECTIONS as readonly string[]).includes(s)) : [...DEFAULT_PREFS.homeHidden],
    };
  }

  setUserPrefs(userId: string, patch: Partial<UserPrefs>): UserPrefs {
    if (patch.theme !== undefined && !THEMES.includes(patch.theme)) throw new SettingsError("invalid theme");
    if (patch.locale !== undefined && !PREF_LOCALES.includes(patch.locale)) throw new SettingsError("invalid locale");
    if (patch.upNextOpen !== undefined && typeof patch.upNextOpen !== "boolean") throw new SettingsError("invalid upNextOpen");
    if (patch.fxStyle !== undefined && !FX_STYLES.includes(patch.fxStyle)) throw new SettingsError("invalid fxStyle");
    if (patch.fxIntensity !== undefined && !(Number.isInteger(patch.fxIntensity) && patch.fxIntensity >= 0 && patch.fxIntensity <= 100)) throw new SettingsError("invalid fxIntensity");
    if (patch.fxSpeed !== undefined && !(Number.isInteger(patch.fxSpeed) && patch.fxSpeed >= 0 && patch.fxSpeed <= 300)) throw new SettingsError("invalid fxSpeed");
    if (patch.homeOrder !== undefined) {
      // An order without some sections is fine (one saved before a section existed, or sent by an older page):
      // they are appended in their default order.
      if (
        !Array.isArray(patch.homeOrder) ||
        patch.homeOrder.length === 0 ||
        patch.homeOrder.length > HOME_SECTIONS.length ||
        new Set(patch.homeOrder).size !== patch.homeOrder.length ||
        !patch.homeOrder.every((s): s is HomeSectionId => typeof s === "string" && (HOME_SECTIONS as readonly string[]).includes(s))
      ) {
        throw new SettingsError("invalid homeOrder");
      }
    }
    if (patch.homeHidden !== undefined) {
      if (
        !Array.isArray(patch.homeHidden) ||
        new Set(patch.homeHidden).size !== patch.homeHidden.length ||
        !patch.homeHidden.every((s): s is HomeSectionId => typeof s === "string" && (HOME_SECTIONS as readonly string[]).includes(s))
      ) {
        throw new SettingsError("invalid homeHidden");
      }
    }
    if (patch.shareLikeActivity !== undefined && typeof patch.shareLikeActivity !== "boolean") throw new SettingsError("invalid shareLikeActivity");
    this.db.setUserPrefs(userId, patch.homeOrder ? { ...patch, homeOrder: completeHomeOrder(patch.homeOrder) } : patch);
    return this.getUserPrefs(userId);
  }

  // ---------------- instance ----------------

  getInstance(): InstanceSettings {
    const stored = this.db.getInstanceValues();
    const num = (key: string, fallback: number) => {
      const v = stored[key];
      return typeof v === "number" ? v : fallback;
    };
    return {
      limits: {
        maxQueue: num("maxQueue", this.initial.limits.maxQueue),
        maxTrackMinutes: num("maxTrackMinutes", this.initial.limits.maxTrackMinutes),
        maxPlaylistTracks: num("maxPlaylistTracks", this.initial.limits.maxPlaylistTracks),
        maxPlaylists: num("maxPlaylists", this.initial.limits.maxPlaylists),
        maxPlaylistSize: num("maxPlaylistSize", this.initial.limits.maxPlaylistSize),
      },
      defaults: {
        idleLeaveSeconds: num("idleLeaveSeconds", this.initial.defaults.idleLeaveSeconds),
        defaultVolume: num("defaultVolume", this.initial.defaults.defaultVolume),
      },
    };
  }

  setInstance(patch: { limits?: Partial<InstanceLimits>; defaults?: Partial<InstanceDefaults> }): InstanceSettings {
    const values: Record<string, number> = {};
    for (const k of LIMIT_KEYS) {
      const v = patch.limits?.[k];
      if (v === undefined) continue;
      if (!inRange(k, v)) throw new SettingsError(`${k} out of range`);
      values[k] = v;
    }
    for (const k of DEFAULT_KEYS) {
      const v = patch.defaults?.[k];
      if (v === undefined) continue;
      if (!inRange(k, v)) throw new SettingsError(`${k} out of range`);
      values[k] = v;
    }
    this.db.setInstanceValues(values);
    return this.getInstance();
  }

  // ---------------- guild ----------------

  getGuild(guildId: string): GuildSettings {
    const row = this.db.getGuildSettings(guildId);
    const d = this.getInstance().defaults;
    return {
      djEnabled: row?.djEnabled ?? false,
      djRoleId: row?.djRoleId ?? null,
      autoplay: row?.autoplay ?? false,
      defaultVolume: row?.defaultVolume ?? d.defaultVolume,
      idleLeaveSeconds: row?.idleLeaveSeconds ?? d.idleLeaveSeconds,
      loudnorm: row?.loudnorm ?? false,
      showRequesterChart: row?.showRequesterChart ?? true,
    };
  }

  setGuild(guildId: string, patch: Partial<GuildSettings>): GuildSettings {
    for (const k of ["djEnabled", "autoplay", "loudnorm", "showRequesterChart"] as const) {
      if (patch[k] !== undefined && typeof patch[k] !== "boolean") throw new SettingsError(`invalid ${k}`);
    }
    if (patch.djRoleId !== undefined && patch.djRoleId !== null && !/^\d{5,25}$/.test(patch.djRoleId)) throw new SettingsError("invalid djRoleId");
    if (patch.defaultVolume !== undefined && !inRange("defaultVolume", patch.defaultVolume)) throw new SettingsError("defaultVolume out of range");
    if (patch.idleLeaveSeconds !== undefined && !inRange("idleLeaveSeconds", patch.idleLeaveSeconds)) throw new SettingsError("idleLeaveSeconds out of range");
    this.db.setGuildSettings(guildId, patch);
    return this.getGuild(guildId);
  }

  /** Guilds whose loudness normalisation is on (pushed to the music server after it restarts). */
  loudnormGuilds(): string[] {
    return this.db.listLoudnormGuilds();
  }
}
