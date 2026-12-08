/**
 * Where the search palette puts what is picked. Absent: the queue (the normal search). A playlist: that playlist, with no
 * play next / play now and no need for control of the player (DESIGN.md "Search and command palette", add-to-playlist mode).
 * Shared by the search and playlists features, which are wired together in app/.
 */
export interface PlaylistSearchTarget {
  kind: 'playlist'
  id: string
  name: string
}

export type SearchTarget = PlaylistSearchTarget
