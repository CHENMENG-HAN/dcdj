import { AUTOPLAY_ID, isRadioRequester, type Locale, messages, radioStationOf } from "../messages.js";
import type { LoopMode, QueueSnapshot, SearchHit, TrackInfo } from "../musicClient.js";
import { QUIZ_REQUESTER } from "../quiz/engine.js";
import type { ResumableInfo } from "../savedQueue.js";
import type { GuildDirectory } from "./directory.js";
import type { WebListener, WebLoop, WebMember, WebPlayerState, WebSearchResult, WebTrack } from "./types.js";

const LOOP: Record<LoopMode, WebLoop> = { LOOP_OFF: "off", LOOP_TRACK: "track", LOOP_QUEUE: "queue" };

type MemberLookup = Pick<GuildDirectory, "member">;

/** A radio station's localized names by its id; undefined for a station this bot does not have (any more). */
export type StationNames = (stationId: string) => Record<Locale, string> | undefined;

/**
 * Resolve each distinct requester once per snapshot (a 500-track queue is usually a few people). Radio tracks are
 * named after their station (`radio:<id>`), or plain "Radio" when it is unknown or the entry predates station names.
 */
export async function resolveMembers(guildId: string, ids: Set<string>, dir: MemberLookup, locale: Locale, stationNames?: StationNames): Promise<Map<string, WebMember>> {
  const entries = await Promise.all(
    [...ids].map(async (id): Promise<[string, WebMember]> => {
      // Tracks the bot queued itself have no Discord user behind them.
      if (id === AUTOPLAY_ID) return [id, { id, name: messages(locale).autoplayName }];
      if (id === QUIZ_REQUESTER) return [id, { id, name: messages(locale).quiz.name }];
      if (isRadioRequester(id)) {
        const station = radioStationOf(id);
        return [id, { id, name: (station !== null ? stationNames?.(station)?.[locale] : undefined) ?? messages(locale).radioName }];
      }
      const m = await dir.member(guildId, id).catch(() => null);
      // Only what the page shows (the directory also knows roles and permissions).
      return [id, m ? { id: m.id, name: m.name, avatarUrl: m.avatarUrl } : { id, name: messages(locale).unknownUser }];
    }),
  );
  return new Map(entries);
}

function toTrack(t: TrackInfo, members: Map<string, WebMember>, locale: Locale): WebTrack {
  if (t.requestedBy === QUIZ_REQUESTER) {
    // A quiz round: its title, link and cover are the answer (docs/features/quiz.md, anti-spoiler).
    return { id: t.id, title: messages(locale).quiz.hiddenTitle, url: "", durationMs: t.durationMs, requestedBy: members.get(t.requestedBy) ?? { id: t.requestedBy, name: messages(locale).quiz.name } };
  }
  return {
    id: t.id,
    title: t.title,
    url: t.url,
    durationMs: t.durationMs,
    requestedBy: members.get(t.requestedBy) ?? { id: t.requestedBy, name: messages(locale).unknownUser },
    thumbnailUrl: t.thumbnailUrl || undefined,
    channel: t.channel || undefined,
  };
}

/** Map the music server's snapshot onto the shape the web UI renders. */
export async function toWebState(
  guildId: string,
  snap: QueueSnapshot,
  dir: MemberLookup,
  locale: Locale,
  resumable: ResumableInfo | null = null,
  autoplay = false,
  listeners: WebListener[] = [],
  /** The station the guild's radio plays, or null when it is off. */
  radioStationId: string | null = null,
  stationNames?: StationNames,
): Promise<WebPlayerState> {
  const active = Boolean(snap.current || snap.upcoming.length > 0);
  const all = [...(snap.current ? [snap.current] : []), ...snap.upcoming];
  const members = await resolveMembers(guildId, new Set(all.map((t) => t.requestedBy)), dir, locale, stationNames);
  return {
    current: snap.current ? toTrack(snap.current, members, locale) : null,
    positionMs: snap.positionMs,
    paused: snap.paused,
    loop: LOOP[snap.loopMode] ?? "off",
    volume: snap.volume,
    autoplay,
    radio: radioStationId === null ? null : { stationId: radioStationId },
    queue: snap.upcoming.map((t) => toTrack(t, members, locale)),
    listeners,
    resumable: active ? null : resumable,
  };
}

export function toWebSearch(hit: SearchHit): WebSearchResult {
  return {
    id: hit.id,
    title: hit.title,
    url: hit.url,
    durationMs: hit.durationMs,
    channel: hit.channel,
    thumbnailUrl: hit.thumbnailUrl || undefined,
  };
}
