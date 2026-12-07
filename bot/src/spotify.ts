/**
 * Optional Spotify support: turns open.spotify.com links into plain track descriptions.
 *
 * Spotify audio cannot be streamed, so each track becomes a `TrackInfo` whose `url` is the
 * original Spotify link and whose `searchQuery` the music server matches against a playable
 * source (YouTube) when the track nears the front of the queue. Tracks and albums use the public
 * metadata endpoints with the client-credentials flow (no user login); playlists are read from the
 * public embed page, because the Web API no longer lists other users' playlists to such tokens.
 */
import type { TrackInfo } from "./musicClient.js";

export type SpotifyKind = "track" | "album" | "playlist";
export interface SpotifyLink {
  kind: SpotifyKind;
  id: string;
}

export interface SpotifyResolved {
  kind: SpotifyKind;
  /** Album or playlist name; the track's own title for a single track. */
  title: string;
  tracks: TrackInfo[];
  /** Entries dropped: local files, episodes, unavailable or null entries, and anything past the limit. */
  skipped: number;
}

export interface SpotifyClient {
  /** `maxTracks` overrides the configured cap for this lookup (playlist imports use the free room in the playlist). */
  resolve(link: SpotifyLink, requestedBy: string, maxTracks?: number): Promise<SpotifyResolved>;
  /**
   * A track's album cover (empty when it has none), one lookup per track: playlists come from the
   * embed page, which carries no covers, and the Web API no longer answers several tracks at once.
   */
  trackCover(id: string): Promise<string>;
}

export class SpotifyError extends Error {
  constructor(
    readonly kind: "not_found" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "SpotifyError";
  }
}

const KINDS = new Set(["track", "album", "playlist"]);
const ID = /^[A-Za-z0-9]{10,40}$/;
/** `intl-de`, `intl-pt-br`, ... */
const INTL = /^intl-[a-z]{2,3}(-[a-z]{2,4})?$/i;

/** Recognises open.spotify.com links (query string ignored) and `spotify:<kind>:<id>` URIs. */
export function parseSpotifyLink(input: string): SpotifyLink | null {
  const text = input.trim();
  const uri = /^spotify:(track|album|playlist):([A-Za-z0-9]+)$/.exec(text);
  if (uri) return ID.test(uri[2]!) ? { kind: uri[1] as SpotifyKind, id: uri[2]! } : null;

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.hostname !== "open.spotify.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] && INTL.test(parts[0])) parts.shift();
  const [kind, id, ...rest] = parts;
  if (!kind || !KINDS.has(kind) || !id || rest.length > 0 || !ID.test(id)) return null;
  return { kind: kind as SpotifyKind, id };
}

/** The id of a Spotify track link (`https://open.spotify.com/track/<id>`), or null for anything else. */
export function spotifyTrackId(url: string): string | null {
  const link = parseSpotifyLink(url);
  return link?.kind === "track" ? link.id : null;
}

interface RawImage {
  url?: string;
  width?: number | null;
}
interface RawTrack {
  id?: string | null;
  name?: string;
  type?: string;
  is_local?: boolean;
  is_playable?: boolean;
  duration_ms?: number;
  artists?: { name?: string }[];
  album?: { name?: string; images?: RawImage[] };
}

/** The `i.scdn.co` image closest to 300px; empty when there is none. */
export function pickImage(images: readonly RawImage[] | undefined): string {
  let best = "";
  let bestDiff = Infinity;
  for (const img of images ?? []) {
    let host: string;
    try {
      host = new URL(img.url ?? "").hostname;
    } catch {
      continue;
    }
    if (host !== "i.scdn.co") continue;
    const diff = Math.abs((img.width ?? 300) - 300);
    if (diff < bestDiff) {
      best = img.url!;
      bestDiff = diff;
    }
  }
  return best;
}

/** Longest artist, song or album name sent to the music server (it truncates too; oversize values are not worth sending). */
const MAX_META_CHARS = 200;
/** At most `MAX_META_CHARS` characters (code points, so a surrogate pair is never cut in half). */
const clipMeta = (s: string): string => {
  const chars = [...s];
  return chars.length > MAX_META_CHARS ? chars.slice(0, MAX_META_CHARS).join("") : s;
};

/** One queueable `TrackInfo` from Spotify's track object, or null for entries we cannot play. */
export function toTrackInfo(raw: RawTrack | null | undefined, requestedBy: string, fallbackImages?: RawImage[], fallbackAlbum?: string): TrackInfo | null {
  if (!raw || raw.is_local || raw.is_playable === false || (raw.type !== undefined && raw.type !== "track")) return null;
  if (!raw.id || !raw.name) return null;
  const artists = (raw.artists ?? []).map((a) => a.name).filter((n): n is string => !!n);
  return {
    id: "",
    title: artists.length ? `${artists.join(", ")} - ${raw.name}` : raw.name,
    url: `https://open.spotify.com/track/${raw.id}`,
    durationMs: raw.duration_ms ?? 0,
    requestedBy,
    thumbnailUrl: pickImage(raw.album?.images?.length ? raw.album.images : fallbackImages),
    searchQuery: artists[0] ? `${artists[0]} ${raw.name}` : raw.name,
    artist: clipMeta(artists.join(", ")),
    trackName: clipMeta(raw.name),
    album: clipMeta(raw.album?.name || fallbackAlbum || ""),
    channel: "",
  };
}

export interface SpotifyOptions {
  clientId: string;
  clientSecret: string;
  /** Most tracks taken from one album or playlist (the instance's playlist limit); a function is read on every lookup. */
  maxTracks?: number | (() => number);
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

const API = "https://api.spotify.com/v1";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
/** Renew the token this long before it expires. */
const TOKEN_MARGIN_MS = 60_000;
const PAGE = 50;
/** Covers remembered by track id (they do not change). */
const MAX_COVERS = 5_000;
const EMBED = "https://open.spotify.com/embed/playlist/";
const NEXT_DATA = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/;

/** One entry of the embed page's `trackList`. */
interface EmbedTrack {
  uri?: string;
  title?: string;
  /** Artist names joined by a comma and a no-break space (U+00A0). */
  subtitle?: string;
  duration?: number;
  isPlayable?: boolean;
  entityType?: string;
}
interface EmbedPlaylist {
  type?: string;
  name?: string;
  trackList?: EmbedTrack[];
}

/** The embed entry in the Web API's track shape (no album or cover: the embed page does not carry them). */
function fromEmbed(t: EmbedTrack): RawTrack | null {
  const id = /^spotify:track:([A-Za-z0-9]+)$/.exec(t.uri ?? "")?.[1];
  if (!id) return null;
  return {
    id,
    name: t.title,
    type: t.entityType,
    is_playable: t.isPlayable,
    duration_ms: t.duration,
    artists: (t.subtitle ?? "").split(/,\xa0/).filter(Boolean).map((name) => ({ name })),
  };
}

interface Page<I> {
  items?: I[];
  next?: string | null;
  total?: number;
}

export function createSpotifyClient(options: SpotifyOptions): SpotifyClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const limit = options.maxTracks ?? 100;
  const basic = Buffer.from(`${options.clientId}:${options.clientSecret}`).toString("base64");

  const covers = new Map<string, string>();
  let token: { value: string; expires: number } | null = null;
  let pendingToken: Promise<string> | null = null;

  // Errors carry a status code only: never the credentials, the token or a response body.
  const send = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new SpotifyError("failed", `Spotify request failed: ${(e as Error).name}`);
    }
  };

  const fetchToken = async (): Promise<string> => {
    const res = await send(TOKEN_URL, {
      method: "POST",
      headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials",
    });
    if (!res.ok) throw new SpotifyError("failed", `Spotify token request failed: HTTP ${res.status}`);
    const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!body?.access_token) throw new SpotifyError("failed", "Spotify token response was malformed");
    token = { value: body.access_token, expires: now() + (body.expires_in ?? 3600) * 1000 - TOKEN_MARGIN_MS };
    return token.value;
  };

  const getToken = async (): Promise<string> => {
    if (token && token.expires > now()) return token.value;
    pendingToken ??= fetchToken().finally(() => {
      pendingToken = null;
    });
    return pendingToken;
  };

  const get = async <T>(path: string): Promise<T> => {
    const res = await send(path.startsWith("http") ? path : `${API}${path}`, { headers: { authorization: `Bearer ${await getToken()}` } });
    if (res.status === 404 || res.status === 400) throw new SpotifyError("not_found", `Spotify: HTTP ${res.status}`);
    if (!res.ok) throw new SpotifyError("failed", `Spotify: HTTP ${res.status}`);
    try {
      return (await res.json()) as T;
    } catch {
      throw new SpotifyError("failed", "Spotify response was malformed");
    }
  };

  /** The playlist behind the public embed page (no token; at most the first 100 entries). */
  const fetchEmbedPlaylist = async (id: string): Promise<EmbedPlaylist> => {
    const res = await send(`${EMBED}${id}`, { headers: { accept: "text/html" } });
    if (res.status === 404 || res.status === 400) throw new SpotifyError("not_found", `Spotify embed: HTTP ${res.status}`);
    if (!res.ok) throw new SpotifyError("failed", `Spotify embed: HTTP ${res.status}`);
    const data = NEXT_DATA.exec(await res.text().catch(() => ""));
    let entity: EmbedPlaylist | undefined;
    try {
      entity = data ? (JSON.parse(data[1]!) as { props?: { pageProps?: { state?: { data?: { entity?: EmbedPlaylist } } } } }).props?.pageProps?.state?.data?.entity : undefined;
    } catch {
      throw new SpotifyError("failed", "Spotify embed page was malformed");
    }
    // An unknown or private playlist renders an error page without an entity.
    if (!entity || entity.type !== "playlist") throw new SpotifyError("not_found", "Spotify embed: no playlist");
    return entity;
  };

  /** Walks pages until `maxTracks` playable tracks are collected or the list ends. */
  async function collect<I>(first: Page<I>, nextPage: (offset: number) => Promise<Page<I>>, pick: (item: I) => TrackInfo | null, cap?: number) {
    const maxTracks = cap ?? (typeof limit === "function" ? limit() : limit);
    const tracks: TrackInfo[] = [];
    let skipped = 0;
    let seen = 0;
    let offset = 0;
    let page = first;
    for (;;) {
      const items = page.items ?? [];
      for (const item of items) {
        if (tracks.length >= maxTracks) break;
        seen++;
        const t = pick(item);
        if (t) tracks.push(t);
        else skipped++;
      }
      offset += items.length;
      if (tracks.length >= maxTracks || !page.next || items.length === 0) {
        // Entries never looked at because of the limit count as skipped too.
        if (page.total !== undefined && page.total > seen) skipped += page.total - seen;
        return { tracks, skipped };
      }
      page = await nextPage(offset);
    }
  }

  return {
    async resolve(link, requestedBy, maxTracks): Promise<SpotifyResolved> {
      const id = encodeURIComponent(link.id);
      if (link.kind === "track") {
        const t = toTrackInfo(await get<RawTrack>(`/tracks/${id}`), requestedBy);
        if (!t) throw new SpotifyError("not_found", "Spotify track is not playable");
        return { kind: "track", title: t.title, tracks: [t], skipped: 0 };
      }
      if (link.kind === "album") {
        const album = await get<{ name?: string; images?: RawImage[]; tracks?: Page<RawTrack> }>(`/albums/${id}`);
        const { tracks, skipped } = await collect(
          album.tracks ?? {},
          (offset) => get<Page<RawTrack>>(`/albums/${id}/tracks?limit=${PAGE}&offset=${offset}`),
          (raw) => toTrackInfo(raw, requestedBy, album.images, album.name),
          maxTracks,
        );
        return { kind: "album", title: album.name ?? "", tracks, skipped };
      }
      // Since February 2026 the Web API only lists the items of playlists the (user) token owns, so
      // client credentials can no longer read them; the public embed page still carries the list.
      const playlist = await fetchEmbedPlaylist(id);
      const items = playlist.trackList ?? [];
      const { tracks, skipped } = await collect(
        { items, total: items.length },
        () => Promise.resolve({}),
        (item) => toTrackInfo(fromEmbed(item), requestedBy),
        maxTracks,
      );
      return { kind: "playlist", title: playlist.name ?? "", tracks, skipped };
    },

    async trackCover(id): Promise<string> {
      const known = covers.get(id);
      if (known !== undefined) return known;
      const raw = await get<RawTrack>(`/tracks/${encodeURIComponent(id)}`);
      const cover = pickImage(raw.album?.images);
      covers.set(id, cover);
      if (covers.size > MAX_COVERS) covers.delete(covers.keys().next().value!);
      return cover;
    },
  };
}
