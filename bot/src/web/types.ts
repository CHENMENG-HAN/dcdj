/**
 * JSON shapes the web console consumes. They mirror `web/src/types.ts` (the UI models) on
 * purpose, so the frontend adapter in M5c is a thin pass-through.
 */

export interface WebMember {
  id: string;
  name: string;
  avatarUrl?: string;
}

export interface WebListener {
  id: string;
  name: string;
  avatarUrl?: string;
  /** True only when DJ mode is enabled for the guild and this member qualifies as a DJ. */
  dj: boolean;
  /** Has at least one active SSE stream for this guild. */
  inWeb: boolean;
}

export type RoomActivityKind = "join" | "leave" | "play" | "skip" | "previous" | "like";
export type RoomActivityPlacement = "end" | "next" | "now";

export interface WebRoomActivity {
  id: string;
  kind: RoomActivityKind;
  actor: WebMember;
  /** ISO timestamp. */
  at: string;
  /** Track title or playlist title depending on `kind`. */
  title?: string;
  /** Number of tracks added when `kind === "play"` added multiple tracks (> 1). */
  count?: number;
  /** Only for `kind === "play"`. */
  placement?: RoomActivityPlacement;
  /** Only for `kind === "previous"`. */
  restarted?: boolean;
}

export interface WebTrack {
  id: string;
  title: string;
  url: string;
  /** 0 when unknown. */
  durationMs: number;
  requestedBy: WebMember;
  thumbnailUrl?: string;
  /** Uploader / channel, when the music server knows it. */
  channel?: string;
}

export type WebLoop = "off" | "track" | "queue";

export interface WebPlayerState {
  current: WebTrack | null;
  positionMs: number;
  paused: boolean;
  loop: WebLoop;
  /** Percent, 0..150. */
  volume: number;
  /** The guild's autoplay setting. */
  autoplay: boolean;
  /** The station the guild's radio plays, or null when the radio is off (see `GET /api/radio/stations`). */
  radio?: { stationId: string } | null;
  queue: WebTrack[];
  /** Non-bot members currently in the bot's voice channel. */
  listeners: WebListener[];
  /** Name of the voice channel the bot is currently in, or null when idle. */
  voiceChannelName?: string | null;
  /** Recent room activity items (newest first, in-memory ring buffer). */
  roomActivities?: WebRoomActivity[];
  /** Set only while the player is idle and a resumable, unexpired saved queue exists. */
  resumable: { count: number; title: string | null; thumbnailUrl: string | null; savedAt: string } | null;
}

/** A radio station (`GET /api/radio/stations`). */
export interface WebRadioStation {
  id: string;
  name: { en: string; "zh-TW": string };
  /** 2–3 `#rrggbb` colours. */
  colors: string[];
  /** Phosphor icon name. */
  icon: string;
  /** False while its pool is still being prepared: starting it fails with `radio_unavailable`. */
  available: boolean;
}

export interface WebHistoryItem {
  /** A decimal string; also the pagination cursor. */
  id: string;
  title: string;
  url: string;
  durationMs: number;
  thumbnailUrl?: string;
  requestedBy: WebMember;
  /** ISO timestamp of when the track started. */
  playedAt: string;
}

export interface WebGuild {
  id: string;
  name: string;
  iconUrl?: string;
  /** Title currently playing there, if any. */
  nowPlaying?: string;
}

export interface WebSearchResult {
  id: string;
  title: string;
  url: string;
  durationMs: number;
  channel: string;
  thumbnailUrl?: string;
}

export interface WebPlaylistSummary {
  /** A decimal string. */
  id: string;
  name: string;
  description: string;
  trackCount: number;
  durationMs: number;
  /** Thumbnails of the first 4 tracks (those without one are left out). */
  covers: string[];
  createdAt: string;
  updatedAt: string;
}

/** What the owner sees: also says which servers the playlist is shared to. */
export interface WebOwnPlaylistSummary extends WebPlaylistSummary {
  /** Guilds (ids) whose members can see and play it. */
  sharedGuildIds: string[];
}

/** A playlist (or liked songs collection) somebody shared to a server. */
export interface WebSharedPlaylistSummary extends WebPlaylistSummary {
  kind?: "playlist" | "favorites";
  owner: WebMember;
  /** The viewer is the owner. */
  mine: boolean;
}

export interface WebPlaylistTrack {
  /** A decimal string. */
  id: string;
  title: string;
  url: string;
  durationMs: number;
  thumbnailUrl: string;
  addedAt: string;
}

export interface WebFavoriteTrack {
  /** A decimal string. */
  id: string;
  title: string;
  url: string;
  durationMs: number;
  thumbnailUrl: string;
  likedAt: string;
}

export interface WebLyricsSource {
  source: "lrclib" | "youtube";
  lang?: string;
  label: string;
}

/** Answer of `GET /api/g/:id/lyrics`. A reported song shows up as `none`. */
export interface WebLyrics {
  /** The track the lyrics are for. Ids restart when the music server does, so a viewer matches the url as well. */
  trackId: string;
  url: string;
  status: "synced" | "plain" | "instrumental" | "none";
  /** `synced` only. */
  lines?: { timeMs: number; text: string }[];
  /** `plain` only. */
  plain?: string;
  /** Which LRCLIB song was matched. */
  match?: { trackName: string; artistName: string };
  source?: "lrclib" | "youtube";
  lang?: string;
  available?: WebLyricsSource[];
}
