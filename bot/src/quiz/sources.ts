/**
 * Where a quiz takes its songs from (docs/features/quiz.md, "題庫"): the server's own charts and
 * history, a radio station's pool, a playlist or liked songs, or a pasted YouTube / Spotify link.
 * Only lists are read here; the songs are extracted by the engine while the lobby is open.
 */
import { status } from "@grpc/grpc-js";
import type { Database } from "../database.js";
import type { Locale } from "../messages.js";
import { messages } from "../messages.js";
import type { MusicApi, TrackInfo } from "../musicClient.js";
import type { Station } from "../radio/stations.js";
import { parseSharedFavoriteId, playableFavoriteIn, playableIn } from "../sharedPlaylists.js";
import { parseSpotifyLink, type SpotifyClient } from "../spotify.js";
import type { GuildDirectory } from "../web/directory.js";
import { shuffled } from "./choices.js";
import type { QuizCandidate, QuizSource } from "./engine.js";
import { quizName, type QuizName } from "./names.js";

export type QuizSourceSpec =
  | { kind: "server" }
  | { kind: "radio"; stationId: string }
  /**
   * A playlist id as the playlist routes take it: one of the user's playlists or one shared to the
   * guild, or `fav:<owner id>` for liked songs (the user's own or shared to the guild).
   */
  | { kind: "playlist"; id: string }
  | { kind: "url"; url: string }
  | { kind: "dj" };

/**
 * More would only cost memory: a game plays at most 20 rounds. Also how much of a pasted link is read
 * (not the playlist import cap: a quiz wants to pick from as much of the list as it can).
 */
export const MAX_CANDIDATES = 500;
/** Names from the radio pools that top up distractors. */
const MAX_BACKUP = 400;
const HISTORY_LIMIT = 500;

export interface SourceDeps {
  db: Pick<Database, "trackChart" | "listRecentDistinct" | "playlists" | "favorites" | "radio">;
  /** Owners of shared playlists must still be members of the guild. */
  directory: Pick<GuildDirectory, "recentMember">;
  stations: () => readonly Station[];
  music: Pick<MusicApi, "resolve">;
  spotify?: Pick<SpotifyClient, "resolve">;
  now?: () => number;
  random?: () => number;
}

export interface SourceContext {
  guildId: string;
  userId: string;
  locale: Locale;
}

export type SourceOutcome = { ok: true; source: QuizSource } | { ok: false; reason: "not_found" | "spotify_disabled" | "nothing_found" };

type Listed = Pick<TrackInfo, "url" | "title" | "durationMs" | "thumbnailUrl" | "searchQuery" | "artist" | "trackName" | "channel">;

function candidate(t: Listed): QuizCandidate {
  return {
    url: t.url,
    title: t.title,
    durationMs: t.durationMs,
    thumbnailUrl: t.thumbnailUrl ?? "",
    ...(t.searchQuery ? { searchQuery: t.searchQuery } : {}),
    ...(t.artist ? { artist: t.artist } : {}),
    ...(t.trackName ? { trackName: t.trackName } : {}),
    ...(t.channel ? { channel: t.channel } : {}),
  };
}

export async function loadQuizSource(d: SourceDeps, spec: QuizSourceSpec, ctx: SourceContext): Promise<SourceOutcome> {
  const m = messages(ctx.locale);
  const random = d.random ?? Math.random;
  if (spec.kind === "dj") {
    return {
      ok: true,
      source: { label: m.quiz.sourceDj, candidates: [], backup: backupNames(d, random), djMode: true },
    };
  }
  const listed = await list(d, spec, ctx, m);
  if (!listed.ok) return listed;
  const seen = new Set<string>();
  const unique = listed.tracks.filter((t) => t.url && !seen.has(t.url) && seen.add(t.url));
  if (unique.length === 0) return { ok: false, reason: "nothing_found" };
  return {
    ok: true,
    source: { label: listed.label, candidates: shuffled(unique, random).slice(0, MAX_CANDIDATES).map(candidate), backup: backupNames(d, random) },
  };
}

async function list(
  d: SourceDeps,
  spec: Exclude<QuizSourceSpec, { kind: "dj" }>,
  ctx: SourceContext,
  m: ReturnType<typeof messages>,
): Promise<{ ok: true; label: string; tracks: Listed[] } | { ok: false; reason: "not_found" | "spotify_disabled" | "nothing_found" }> {
  switch (spec.kind) {
    case "server": {
      const now = (d.now ?? Date.now)();
      return { ok: true, label: m.quiz.sourceServer, tracks: [...d.db.trackChart(ctx.guildId, "all", now), ...d.db.listRecentDistinct(ctx.guildId, HISTORY_LIMIT)] };
    }
    case "radio": {
      const station = d.stations().find((s) => s.id === spec.stationId);
      if (!station) return { ok: false, reason: "not_found" };
      return { ok: true, label: station.name[ctx.locale], tracks: d.db.radio.pool(station.id) };
    }
    case "playlist": {
      const favOwner = parseSharedFavoriteId(spec.id);
      if (favOwner !== null) {
        const found = await playableFavoriteIn(d.db.favorites, d.directory, ctx.guildId, ctx.userId, favOwner);
        if (!found) return { ok: false, reason: "not_found" };
        return { ok: true, label: found.own ? m.favoritesName : m.sharedFavoritesName(found.owner?.name ?? ""), tracks: found.tracks };
      }
      const found = /^\d{1,15}$/.test(spec.id) ? await playableIn(d.db.playlists, d.directory, ctx.guildId, ctx.userId, Number(spec.id)) : null;
      if (!found) return { ok: false, reason: "not_found" };
      return { ok: true, label: found.playlist.name, tracks: found.tracks };
    }
    case "url": {
      const link = parseSpotifyLink(spec.url);
      if (link) {
        if (!d.spotify) return { ok: false, reason: "spotify_disabled" };
        const r = await d.spotify.resolve(link, "", MAX_CANDIDATES);
        return { ok: true, label: r.title, tracks: r.tracks };
      }
      try {
        const r = await d.music.resolve(spec.url, MAX_CANDIDATES);
        return { ok: true, label: r.playlistTitle || (r.tracks[0]?.title ?? ""), tracks: r.tracks };
      } catch (err) {
        if ((err as { code?: number })?.code === status.NOT_FOUND) return { ok: false, reason: "nothing_found" };
        throw err;
      }
    }
  }
}

/** Distractor names from every station's pool, for sources with too few songs of the answer's language. */
function backupNames(d: SourceDeps, random: () => number): QuizName[] {
  const all = d.stations().flatMap((s) => d.db.radio.pool(s.id));
  return shuffled(all, random)
    .slice(0, MAX_BACKUP)
    .map((t) => quizName(t))
    .filter((n) => n.confident);
}
