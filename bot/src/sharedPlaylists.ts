import type { FavoriteTrackRow, FavoritesStore, SharedFavoritesRow } from "./favorites.js";
import type { PlaylistRow, PlaylistStore, PlaylistTrackRow } from "./playlists.js";
import type { GuildDirectory, MemberSummary } from "./web/directory.js";

type Store = Pick<PlaylistStore, "get" | "tracks" | "listShared" | "getShared" | "sharedTracks">;
type FavStore = Pick<FavoritesStore, "list" | "listShared" | "getShared">;
type Members = Pick<GuildDirectory, "recentMember">;

export const SHARED_FAVORITE_PREFIX = "fav:";
export const sharedFavoriteId = (ownerId: string): string => `${SHARED_FAVORITE_PREFIX}${ownerId}`;
export function parseSharedFavoriteId(raw: string): string | null {
  const m = /^fav:(\d{5,25})$/.exec(raw);
  return m ? m[1]! : null;
}

export interface SharedPlaylist {
  playlist: PlaylistRow;
  owner: MemberSummary;
}

export interface SharedFavorites {
  favorites: SharedFavoritesRow;
  owner: MemberSummary;
}

/** Playlists shared to the guild whose owner is still a member there, most recently updated first. */
export async function visibleShared(store: Store, dir: Members, guildId: string): Promise<SharedPlaylist[]> {
  const rows = store.listShared(guildId);
  const owners = new Map<string, Promise<MemberSummary | null>>();
  for (const r of rows) if (!owners.has(r.ownerId)) owners.set(r.ownerId, dir.recentMember(guildId, r.ownerId).catch(() => null));
  const out: SharedPlaylist[] = [];
  for (const playlist of rows) {
    const owner = await owners.get(playlist.ownerId)!;
    if (owner) out.push({ playlist, owner });
  }
  return out;
}

/** One playlist shared to the guild, if its owner is still a member there. */
export async function visibleSharedOne(store: Store, dir: Members, guildId: string, id: number): Promise<SharedPlaylist | null> {
  const playlist = store.getShared(guildId, id);
  if (!playlist) return null;
  const owner = await dir.recentMember(guildId, playlist.ownerId).catch(() => null);
  return owner ? { playlist, owner } : null;
}

/** What a user may play in a guild: their own playlist, or one shared there by a member. Null otherwise. */
export async function playableIn(store: Store, dir: Members, guildId: string, userId: string, id: number): Promise<{ playlist: PlaylistRow; tracks: PlaylistTrackRow[] } | null> {
  const own = store.get(userId, id);
  if (own) return { playlist: own, tracks: store.tracks(userId, id) };
  const shared = await visibleSharedOne(store, dir, guildId, id);
  return shared ? { playlist: shared.playlist, tracks: store.sharedTracks(guildId, id) } : null;
}

/** Liked songs collections shared to the guild whose owner is still a member there, most recently updated first. */
export async function visibleSharedFavorites(store: Pick<FavStore, "listShared">, dir: Members, guildId: string): Promise<SharedFavorites[]> {
  const rows = store.listShared(guildId);
  const owners = new Map<string, Promise<MemberSummary | null>>();
  for (const r of rows) if (!owners.has(r.ownerId)) owners.set(r.ownerId, dir.recentMember(guildId, r.ownerId).catch(() => null));
  const out: SharedFavorites[] = [];
  for (const favorites of rows) {
    const owner = await owners.get(favorites.ownerId)!;
    if (owner) out.push({ favorites, owner });
  }
  return out;
}

/** One member's liked songs shared to the guild, if its owner is still a member there. */
export async function visibleSharedFavoriteOne(store: Pick<FavStore, "getShared">, dir: Members, guildId: string, ownerId: string): Promise<SharedFavorites | null> {
  const favorites = store.getShared(guildId, ownerId);
  if (!favorites) return null;
  const owner = await dir.recentMember(guildId, ownerId).catch(() => null);
  return owner ? { favorites, owner } : null;
}

/** What a user may play in a guild from a `fav:<ownerId>` id: their own favorites, or one shared there by a member. */
export async function playableFavoriteIn(
  store: Pick<FavStore, "list" | "getShared">,
  dir: Members,
  guildId: string,
  viewerId: string,
  ownerId: string,
): Promise<{ owner: MemberSummary | null; tracks: FavoriteTrackRow[]; own: boolean } | null> {
  if (ownerId === viewerId) return { owner: null, tracks: store.list(viewerId), own: true };
  const shared = await visibleSharedFavoriteOne(store, dir, guildId, ownerId);
  return shared ? { owner: shared.owner, tracks: store.list(ownerId), own: false } : null;
}
