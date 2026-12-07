import { useRef, useState, type RefObject } from 'react'
import type { Placement, PlayResult } from '@/api/client.ts'
import { playlistOps } from '@/hooks/playlistOps.ts'
import { addedToPlaylistMessage } from '@/hooks/useAddToPlaylist.tsx'
import { msg } from '@/i18n/index.ts'
import type { SearchTarget } from '@/lib/searchTarget.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import type { SearchResult } from '@/types.ts'
import { toast } from '@/ui/index.ts'
import { addedMessage, addSequentially } from './adding.ts'
import { addRecent, readRecent, removeRecent } from './recentSearches.ts'
import type { SearchCache } from './searchCache.ts'
import { SearchView } from './SearchView.tsx'
import type { DetectedUrl } from '@/lib/urlDetect.ts'
import { isQueued } from './trackKey.ts'
import { useSearch } from './useSearch.ts'
import { useTransientSet } from './useTransientSet.ts'

const NONE: ReadonlySet<string> = new Set()
const NO_RESULTS: SearchResult[] = []
const URL_MARK = 'url'

/** What a host (the palette or the page) supplies; the panel itself is the same in both. */
export interface SearchHostProps {
  /** Rejects with ApiError, or with an AbortError once the signal aborts. */
  search: (query: string, signal: AbortSignal) => Promise<SearchResult[]>
  /** Kept by the guild page so reopening the palette does not repeat searches (5 minutes). */
  cache: SearchCache
  /** Adds a link or query to the queue. Resolves undefined when it failed (already toasted). */
  add: (query: string, placement?: Placement) => Promise<PlayResult | undefined>
  /** trackKey()s of the track playing and the upcoming ones. */
  queued: ReadonlySet<string>
  /** Why adding is off (permission, connection), or null. Searching still works. */
  blockedReason: string | null
  /** The server resolves Spotify links (`features.spotify`). */
  spotifyEnabled?: boolean
  /** DJ mode is on and the viewer is not a DJ: adding at the end still works, play next and play now do not. */
  djLocked?: boolean
  /** Playlist mode: picks go into this playlist instead of the queue (and nothing needs control of the player). */
  target?: SearchTarget
  /** trackKey()s of the target playlist's songs (the "in playlist" badge). */
  listed?: ReadonlySet<string>
}

export interface SearchPanelProps extends SearchHostProps {
  variant: 'palette' | 'page'
  inputRef?: RefObject<HTMLInputElement | null>
  autoFocus?: boolean
  onEscape: () => void
}

/** Wires the search hook, recent searches, selection and adding to the SearchView. */
export function SearchPanel({ variant, inputRef, autoFocus, onEscape, search, cache, add, queued, blockedReason: hostBlockedReason, spotifyEnabled, djLocked: hostDjLocked = false, target, listed = NONE }: SearchPanelProps) {
  // In playlist mode nothing here is the player's business: no permission block, no DJ limits.
  const playlist = target?.kind === 'playlist' ? target : undefined
  const blockedReason = playlist ? null : hostBlockedReason
  const djLocked = playlist ? false : hostDjLocked
  const [recents, setRecents] = useState(readRecent)
  const s = useSearch({ search, cache, onResults: (q) => setRecents(addRecent(q)) })
  const results = s.state.status === 'ready' ? s.state.results : NO_RESULTS

  // Selection belongs to one result list: a new list starts with nothing selected.
  const [selection, setSelection] = useState<{ list: SearchResult[]; ids: ReadonlySet<string> }>({ list: NO_RESULTS, ids: NONE })
  const selected = selection.list === results ? selection.ids : NONE
  const edit = (change: (ids: Set<string>) => void) =>
    setSelection((prev) => {
      const ids = new Set(prev.list === results ? prev.ids : NONE)
      change(ids)
      return { list: results, ids }
    })

  const added = useTransientSet()
  const [pending, setPending] = useState<ReadonlySet<string>>(NONE)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  /** Runs one add at a time; returns false when it was refused. */
  async function exclusive<T>(job: () => Promise<T>): Promise<T | undefined> {
    if (blockedReason !== null || busyRef.current) return undefined
    busyRef.current = true
    setBusy(true)
    try {
      return await job()
    } finally {
      busyRef.current = false
      setBusy(false)
      setPending(NONE)
    }
  }

  /** One row: pending while in flight, then ✓ and deselected. Resolves the play result. */
  async function addRow(row: SearchResult, placement?: Placement): Promise<PlayResult | undefined> {
    setPending(new Set([row.id]))
    const result = await (placement ? add(row.url, placement) : add(row.url))
    if (result) {
      added.mark(row.id)
      edit((ids) => ids.delete(row.id))
    }
    return result
  }

  /** A DJ-only placement from a viewer who is not a DJ: nothing happens (the UI already hides the way to ask for it). */
  const refused = (placement?: Placement) => djLocked && placement !== undefined && placement !== 'end'

  /** Playlist mode: one request for all of `rows`; the rows that went in get the ✓. Resolves false when it failed (already toasted). */
  async function addRowsToPlaylist(rows: SearchResult[]): Promise<boolean> {
    if (!playlist) return false
    const fresh = rows.filter((r) => !isQueued(listed, r.url))
    if (fresh.length === 0) {
      toast.success(rows.length === 1 ? msg.playlists.alreadyIn(playlist.name) : addedToPlaylistMessage(playlist.name, rows.length, { added: 0, skipped: 0, duplicates: rows.length }))
      return true
    }
    setPending(new Set(fresh.map((r) => r.id)))
    const r = await playlistOps.addTracks(playlist.id, { tracks: fresh.map(toTrackInput) })
    if (!r) return false
    toast.success(addedToPlaylistMessage(playlist.name, rows.length, { ...r, duplicates: r.duplicates + (rows.length - fresh.length) }))
    if (r.added > 0) fresh.forEach((row) => added.mark(row.id))
    edit((ids) => rows.forEach((row) => ids.delete(row.id)))
    return true
  }

  const addResult = (row: SearchResult, placement?: Placement) => {
    if (playlist) {
      if (placement === undefined) void exclusive(() => addRowsToPlaylist([row]))
      return
    }
    if (refused(placement)) return
    void exclusive(async () => {
      const result = await addRow(row, placement)
      if (result) toast.success(addedMessage(result, placement))
    })
  }

  const addSelected = () =>
    void exclusive(async () => {
      // Result order, not the order they were ticked.
      const rows = results.filter((r) => selected.has(r.id))
      if (rows.length === 0) return
      if (playlist) {
        await addRowsToPlaylist(rows)
        return
      }
      const outcome = await addSequentially(rows, async (row) => (await addRow(row)) !== undefined)
      if (outcome.failed) toast.error(msg.search.addFailed(outcome.failed.title))
      if (outcome.added.length > 0) toast.success(msg.search.addedCount(outcome.added.length))
    })

  const addUrl = (detected: DetectedUrl, placement?: Placement) => {
    if (playlist) {
      if (placement !== undefined) return
      void exclusive(async () => {
        setPending(new Set([URL_MARK]))
        const r = await playlistOps.addTracks(playlist.id, { url: detected.url })
        if (!r) return
        toast.success(r.added === 0 && r.skipped === 0 && r.duplicates > 0 ? msg.playlists.alreadyIn(playlist.name) : msg.playlists.addedFromUrl(playlist.name, r.added, r.skipped + r.duplicates))
        if (r.added > 0) added.mark(URL_MARK)
      })
      return
    }
    if (refused(placement)) return
    void exclusive(async () => {
      setPending(new Set([URL_MARK]))
      const result = await (placement ? add(detected.url, placement) : add(detected.url))
      if (!result) return
      added.mark(URL_MARK)
      toast.success(addedMessage(result, placement))
    })
  }

  const pickRecent = (query: string) => s.submit(query)

  return (
    <SearchView
      variant={variant}
      inputRef={inputRef}
      autoFocus={autoFocus}
      text={s.text}
      onTextChange={(text, composing) => s.setText(text, { defer: composing })}
      state={s.state}
      secondsLeft={s.secondsLeft}
      stale={s.stale}
      recents={recents}
      queued={playlist ? listed : queued}
      playlistName={playlist?.name}
      selected={selected}
      added={added.ids}
      pending={pending}
      urlAdded={added.ids.has(URL_MARK)}
      urlPending={pending.has(URL_MARK)}
      blockedReason={blockedReason}
      spotifyEnabled={spotifyEnabled}
      djLocked={djLocked}
      busy={busy}
      onSubmit={() => s.submit()}
      onPickRecent={pickRecent}
      onRemoveRecent={(q) => setRecents(removeRecent(q))}
      onAddResult={addResult}
      onToggleResult={(row) => blockedReason === null && edit((ids) => (ids.has(row.id) ? ids.delete(row.id) : ids.add(row.id)))}
      onAddSelected={addSelected}
      onSelectAll={() => edit((ids) => results.forEach((r) => ids.add(r.id)))}
      onClearSelection={() => edit((ids) => ids.clear())}
      onAddUrl={addUrl}
      onEscape={onEscape}
    />
  )
}
