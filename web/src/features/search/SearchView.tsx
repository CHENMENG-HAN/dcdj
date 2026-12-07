import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { HeartIcon, MagnifyingGlassIcon, PlayIcon, PlaylistIcon, PlusIcon, QueueIcon, TimerIcon, WarningIcon, XIcon } from '@phosphor-icons/react'
import { Autocomplete, Button as AriaButton, Input, SearchField } from 'react-aria-components'
import type { Placement } from '@/api/client.ts'
import { useAddToPlaylist } from '@/hooks/useAddToPlaylist.tsx'
import { useFavorites } from '@/hooks/useFavorites.ts'
import { msg } from '@/i18n/index.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { cn } from '@/lib/utils.ts'
import { Button, EmptyState, ErrorState, Kbd, Menu, Skeleton, TrackListBox, type MenuItemDef } from '@/ui/index.ts'
import { focusRing } from '@/ui/styles.ts'
import { RecentList } from './RecentList.tsx'
import { ResultRow } from './ResultRow.tsx'
import { isQueued } from './trackKey.ts'
import { UrlCard } from './UrlCard.tsx'
import { detectUrl, isSpotify, type DetectedUrl } from '@/lib/urlDetect.ts'
import { isSearchable, type SearchState } from './useSearch.ts'
import type { SearchResult } from '@/types.ts'

const SKELETON_ROWS = 6

export interface SearchViewProps {
  /** `palette` is the modal (bounded height, scrolls inside); `page` sits in the page flow. */
  variant: 'palette' | 'page'
  /** Owned by the host so it can focus the input. */
  inputRef?: RefObject<HTMLInputElement | null>
  autoFocus?: boolean
  text: string
  /** `composing`: an IME is mid-composition, so the text is not final yet. */
  onTextChange: (text: string, composing: boolean) => void
  state: SearchState
  secondsLeft: number
  /** The input holds a query the shown results are not for (a search is about to run). */
  stale: boolean
  recents: readonly string[]
  /** trackKey()s of everything playing or queued. */
  queued: ReadonlySet<string>
  selected: ReadonlySet<string>
  /** Result ids added within the last 3 seconds. */
  added: ReadonlySet<string>
  /** Result ids with an add in flight. */
  pending: ReadonlySet<string>
  /** A link was added within the last 3 seconds. */
  urlAdded: boolean
  urlPending: boolean
  /** Why adding is off (permission, connection), or null. Searching still works. */
  blockedReason: string | null
  /** The server resolves Spotify links; without it a Spotify link cannot be added. Missing counts as off. */
  spotifyEnabled?: boolean
  /** DJ mode is on and the viewer is not a DJ: play next and play now are off (menu items disabled, key hints hidden). */
  djLocked?: boolean
  /** Playlist mode (the palette opened from a playlist): picks go into this playlist, `queued` holds its tracks, and there is no placement. */
  playlistName?: string
  /** Something is being added: further adds wait. */
  busy: boolean
  onSubmit: () => void
  onPickRecent: (query: string) => void
  onRemoveRecent: (query: string) => void
  /** `placement` is omitted for the plain add (end of the queue). */
  onAddResult: (result: SearchResult, placement?: Placement) => void
  onToggleResult: (result: SearchResult) => void
  onAddSelected: () => void
  onSelectAll: () => void
  onClearSelection: () => void
  onAddUrl: (detected: DetectedUrl, placement?: Placement) => void
  /** Escape with an empty input: the palette closes, the page lets go of the input. */
  onEscape: () => void
}

/**
 * The search UI, with no state of its own beyond what is needed to read the keyboard (section 7).
 * Focus never leaves the input: React Aria's Autocomplete moves a virtual highlight through the
 * list (aria-activedescendant), and this component turns Enter, Ctrl+Enter, Shift+Enter and Esc into intents.
 */
export function SearchView(props: SearchViewProps) {
  const { variant, inputRef, autoFocus, text, state, stale, recents } = props
  const detected = detectUrl(text)
  const results = state.status === 'ready' ? state.results : null
  const bodyRef = useRef<HTMLDivElement>(null)
  const ownInput = useRef<HTMLInputElement>(null)
  const input = inputRef ?? ownInput
  /** Mouse use must not strand focus on a row, checkbox or button: the keyboard path lives in the input. */
  const keepFocus =
    <A extends unknown[]>(fn: (...args: A) => void) =>
    (...args: A) => {
      fn(...args)
      input.current?.focus()
    }
  const composing = useRef(false)
  /** The row whose "more" menu is open. The menu lives outside the Autocomplete, which would otherwise take over its keys. */
  const [menu, setMenu] = useState<{ row: SearchResult; anchor: RefObject<HTMLElement> } | null>(null)
  const blocked = props.blockedReason !== null
  // "Add to playlist" needs no control of the player, so it is offered even when adding to the queue is off.
  const playlists = useAddToPlaylist({ onDialogClosed: () => input.current?.focus() })
  const favorites = useFavorites()
  const dialogOpen = useRef(false)
  useLayoutEffect(() => {
    dialogOpen.current = playlists.dialogOpen
  })
  const refocusInput = () =>
    requestAnimationFrame(() => {
      // A dialog that just opened takes the focus; it gives it back to the input when it closes.
      if (!dialogOpen.current) input.current?.focus()
    })
  // The row menu is opened by this component (`isOpen`), so it never reports opening: fetch the playlists here.
  const menuOpen = menu !== null
  const ensurePlaylists = playlists.onMenuOpen
  useEffect(() => {
    if (menuOpen) ensurePlaylists(true)
  }, [menuOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  const selectedRows = (props.state.status === 'ready' ? props.state.results : []).filter((r) => props.selected.has(r.id))

  /**
   * Index of the highlighted row within the list on screen, or null when nothing is highlighted.
   * Read from the row's own `data-focused`, which React Aria sets the moment the highlight moves;
   * the input's aria-activedescendant follows a little later (it is deliberately delayed after typing).
   */
  function highlighted(): number | null {
    if (!bodyRef.current) return null
    const options = Array.from(bodyRef.current.querySelectorAll('[role="option"]'))
    const index = options.findIndex((o) => o.hasAttribute('data-focused'))
    return index < 0 ? null : index
  }

  function onEnter(e: KeyboardEvent) {
    const toggle = e.ctrlKey || e.metaKey
    // Playlist mode has no placement: Alt+Enter and Alt+Shift+Enter do nothing.
    if (props.playlistName !== undefined && e.altKey && !toggle) return
    const next = e.altKey && !toggle && !e.shiftKey
    // Alt+Shift+Enter: play now. Alt makes it a placement, so it never reaches Shift+Enter (add the selection).
    const now = e.altKey && !toggle && e.shiftKey
    // Play next and play now belong to DJs while DJ mode is on: quietly do nothing for anyone else.
    if ((next || now) && props.djLocked) return
    if (detected) {
      if (isSpotify(detected.kind) && !props.spotifyEnabled) return
      props.onAddUrl(detected, now ? 'now' : next ? 'next' : undefined)
      return
    }
    const index = highlighted()
    if (toggle) {
      const row = index === null ? undefined : results?.[index]
      if (row) props.onToggleResult(row)
      return
    }
    if (now) {
      // Alt+Shift+Enter: play the highlighted result now (same guard as Alt+Enter).
      const row = index === null || stale ? undefined : results?.[index]
      if (row) props.onAddResult(row, 'now')
      return
    }
    if (e.shiftKey) {
      props.onAddSelected()
      return
    }
    if (next) {
      // Alt+Enter: play the highlighted result next. Only a settled list: not while the input is ahead of it.
      const row = index === null || stale ? undefined : results?.[index]
      if (row) props.onAddResult(row, 'next')
      return
    }
    if (state.status === 'idle' && !isSearchable(text)) {
      const recent = index === null ? undefined : recents[index]
      if (recent !== undefined) props.onPickRecent(recent)
      return
    }
    // Enter right after typing means "search now", not "add the row that is still showing".
    const row = index === null || stale ? undefined : results?.[index]
    if (row) props.onAddResult(row)
    else props.onSubmit()
  }

  function onKeyDownCapture(e: KeyboardEvent<HTMLElement>) {
    if (e.target !== input.current) return
    // Enter confirms an IME composition: never treat it as a command.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (text !== '') props.onTextChange('', false)
      else props.onEscape()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      onEnter(e)
    } else if (e.key === 'Delete' && text === '' && state.status === 'idle') {
      // Forget the highlighted recent search (the mouse has an X on the row).
      const index = highlighted()
      const recent = index === null ? undefined : recents[index]
      if (recent !== undefined) {
        e.preventDefault()
        props.onRemoveRecent(recent)
      }
    }
  }

  const live =
    state.status === 'loading'
      ? msg.search.loading
      : state.status === 'rate-limited'
        ? msg.search.rateLimitedShort
        : results
          ? results.length > 0
            ? msg.search.resultCount(results.length)
            : msg.search.noResults(state.status === 'ready' ? state.query : '')
          : ''

  return (
    <div className={cn('flex flex-col', variant === 'palette' ? 'min-h-0 flex-1' : 'gap-3')} onKeyDownCapture={onKeyDownCapture}>
      {props.playlistName !== undefined ? (
        <p className={cn('shrink-0 truncate text-sm font-medium text-text-muted', variant === 'palette' ? 'px-4 pt-3' : '')}>{msg.search.addingTo(props.playlistName)}</p>
      ) : null}
      <Autocomplete inputValue={text} onInputChange={(value) => props.onTextChange(value, composing.current)}>
        <SearchField
          aria-label={msg.search.inputLabel}
          autoFocus={autoFocus}
          className={cn(
            'group/search flex shrink-0 items-center gap-3 px-4',
            variant === 'palette'
              ? cn('border-b border-border', props.playlistName !== undefined ? 'h-12' : 'h-14')
              : 'h-11 rounded-lg border border-border-strong bg-surface-2 transition-colors focus-within:border-accent-text',
          )}
        >
          <MagnifyingGlassIcon aria-hidden className="size-5 shrink-0 text-text-muted" />
          <Input
            ref={input}
            placeholder={props.playlistName !== undefined ? msg.search.playlistPlaceholder(props.playlistName) : msg.search.placeholder}
            onCompositionStart={() => {
              composing.current = true
            }}
            onCompositionEnd={(e) => {
              composing.current = false
              props.onTextChange(e.currentTarget.value, false)
            }}
            className="min-w-0 flex-1 bg-transparent text-lg text-text outline-hidden placeholder:text-text-subtle [&::-webkit-search-cancel-button]:hidden"
          />
          <AriaButton
            aria-label={msg.search.clearInput}
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-sm text-text-muted group-data-empty/search:hidden',
              'data-hovered:bg-surface-3 data-hovered:text-text',
              focusRing,
            )}
          >
            <XIcon aria-hidden className="size-4" />
          </AriaButton>
          {variant === 'palette' ? <Kbd>Esc</Kbd> : null}
        </SearchField>

        <div ref={bodyRef} className={cn(variant === 'palette' ? 'min-h-0 flex-1 overflow-y-auto p-2' : '')}>
          <Body
            {...props}
            onAddResult={keepFocus(props.onAddResult)}
            onToggleResult={keepFocus(props.onToggleResult)}
            onPickRecent={keepFocus(props.onPickRecent)}
            onAddUrl={keepFocus(props.onAddUrl)}
            onSubmit={keepFocus(props.onSubmit)}
            detected={detected}
            results={results}
            isLiked={favorites.isLiked}
            onToggleLike={keepFocus((r: SearchResult) => {
              void favorites.toggle(toTrackInput(r))
            })}
            onOpenMenu={props.playlistName !== undefined ? undefined : (row, anchor) => setMenu({ row, anchor: { current: anchor } })}
          />
        </div>
      </Autocomplete>
      {menu ? (
        <Menu
          aria-label={msg.search.rowMenu(menu.row.title)}
          placement="bottom end"
          triggerRef={menu.anchor}
          isOpen
          onOpenChange={(open) => {
            playlists.onMenuOpen(open)
            if (open) return
            setMenu(null)
            refocusInput()
          }}
          items={[
            { id: 'end', label: msg.search.addToQueue, icon: <PlusIcon aria-hidden />, isDisabled: blocked, onAction: () => props.onAddResult(menu.row) },
            { id: 'next', label: msg.search.playNext, icon: <QueueIcon aria-hidden />, shortcut: 'Alt+↵', isDisabled: blocked || props.djLocked, onAction: () => props.onAddResult(menu.row, 'next') },
            { id: 'now', label: msg.search.playNow, icon: <PlayIcon aria-hidden />, shortcut: 'Alt+Shift+↵', isDisabled: blocked || props.djLocked, onAction: () => props.onAddResult(menu.row, 'now') },
            playlists.item([toTrackInput(menu.row)], { separatorBefore: true }),
            {
              id: 'favorite',
              label: favorites.isLiked(menu.row.url) ? msg.favorites.unlikeAction : msg.favorites.likeAction,
              icon: <HeartIcon aria-hidden weight={favorites.isLiked(menu.row.url) ? 'fill' : 'regular'} />,
              onAction: () => {
                const input = toTrackInput(menu.row)
                if (favorites.isLiked(menu.row.url)) void favorites.unlike(menu.row.url, { toast: msg.favorites.removed })
                else void favorites.like(input, { toast: msg.favorites.liked })
              },
            },
          ]}
        />
      ) : null}
      {playlists.dialog}
      <p role="status" className="sr-only">
        {live}
      </p>
      <Footer
        {...props}
        onAddSelected={keepFocus(props.onAddSelected)}
        onSelectAll={keepFocus(props.onSelectAll)}
        onClearSelection={keepFocus(props.onClearSelection)}
        hasUrl={detected !== null}
        playlistItems={playlists.items(selectedRows.map(toTrackInput))}
        onPlaylistMenuOpen={(open) => {
          playlists.onMenuOpen(open)
          if (!open) refocusInput()
        }}
      />
    </div>
  )
}

type BodyProps = SearchViewProps & {
  detected: DetectedUrl | null
  results: SearchResult[] | null
  isLiked: (url: string) => boolean
  onToggleLike: (row: SearchResult) => void
  onOpenMenu?: (row: SearchResult, anchor: HTMLElement) => void
}

function Body(p: BodyProps) {
  const { detected, state, results } = p
  if (detected) {
    return (
      <UrlCard
        detected={detected}
        queued={detected.kind === 'video' && isQueued(p.queued, detected.url)}
        added={p.urlAdded}
        pending={p.urlPending}
        blockedReason={p.blockedReason}
        spotifyEnabled={p.spotifyEnabled}
        inPlaylist={p.playlistName !== undefined}
        onAdd={() => p.onAddUrl(detected)}
      />
    )
  }
  if (state.status === 'idle') {
    return p.recents.length > 0 ? (
      <RecentList queries={p.recents} onPick={p.onPickRecent} onRemove={p.onRemoveRecent} />
    ) : (
      <EmptyState icon={<MagnifyingGlassIcon />} title={msg.search.idleTitle} description={p.spotifyEnabled ? msg.search.idleDescriptionSpotify : msg.search.idleDescription} className="py-10" />
    )
  }
  if (state.status === 'loading') {
    return (
      <div aria-busy="true" aria-label={msg.search.loading} className="flex flex-col gap-0.5">
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div key={i} className="flex h-14 items-center gap-3 px-2">
            <Skeleton className="size-8" />
            <Skeleton className="size-10" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-3/5" />
              <Skeleton className="h-3 w-1/4" />
            </div>
            <Skeleton className="h-3 w-10" />
          </div>
        ))}
      </div>
    )
  }
  if (state.status === 'rate-limited') {
    return (
      <EmptyState
        icon={<TimerIcon />}
        title={msg.search.rateLimited(p.secondsLeft)}
        description={msg.search.rateLimitedHint}
        className="py-10 tabular-nums"
      />
    )
  }
  if (state.status === 'error') {
    return <ErrorState title={msg.search.failedTitle} description={state.message} onRetry={p.onSubmit} className="py-10" />
  }
  if (results && results.length === 0) {
    return <EmptyState icon={<MagnifyingGlassIcon />} title={msg.search.noResults(state.query)} description={msg.search.noResultsHint} className="py-10" />
  }
  return (
    <TrackListBox key={state.query} aria-label={msg.search.resultsLabel} autoFocus="first">
      {(results ?? []).map((r) => (
        <ResultRow
          key={r.id}
          result={r}
          selected={p.selected.has(r.id)}
          queued={isQueued(p.queued, r.url)}
          added={p.added.has(r.id)}
          pending={p.pending.has(r.id)}
          addDisabled={p.blockedReason !== null}
          onAdd={() => p.onAddResult(r)}
          badge={p.playlistName !== undefined ? msg.search.inPlaylistBadge : undefined}
          liked={p.isLiked(r.url)}
          onToggleLike={() => void p.onToggleLike(r)}
          onOpenMenu={p.onOpenMenu ? (anchor) => p.onOpenMenu?.(r, anchor) : undefined}
          onToggle={() => p.onToggleResult(r)}
        />
      ))}
    </TrackListBox>
  )
}

function Hint({ keys, children }: { keys: string; children: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <Kbd>{keys}</Kbd>
      {children}
    </span>
  )
}

function Footer(p: SearchViewProps & { hasUrl: boolean; playlistItems: MenuItemDef[]; onPlaylistMenuOpen: (open: boolean) => void }) {
  const count = p.selected.size
  const blocked = p.blockedReason !== null
  const message = blocked ? (
    <p className="flex min-w-0 items-center gap-2 text-sm text-text">
      <WarningIcon aria-hidden className="size-4 shrink-0 text-warning" />
      <span className="truncate">{p.blockedReason}</span>
    </p>
  ) : null

  if (count > 0 && !p.hasUrl) {
    return (
      <div className="flex min-h-12 shrink-0 items-center gap-2 border-t border-border px-3 py-2">
        <p className="mr-auto text-sm font-medium text-text tabular-nums" aria-live="polite">
          {msg.search.selected(count)}
        </p>
        {message}
        <Button size="sm" variant="ghost" onPress={p.onSelectAll}>
          {msg.search.selectAll}
        </Button>
        <Button size="sm" variant="ghost" onPress={p.onClearSelection}>
          {msg.search.clearSelection}
        </Button>
        {p.playlistName !== undefined ? null : (
          <Menu
            aria-label={msg.playlists.addToPlaylistMore}
            placement="top end"
            items={p.playlistItems}
            onOpenChange={p.onPlaylistMenuOpen}
            trigger={
              <Button size="sm" variant="ghost">
                <PlaylistIcon aria-hidden className="size-4" />
                {msg.playlists.addToPlaylistMore}
              </Button>
            }
          />
        )}
        {blocked ? null : (
          <Button size="sm" variant="primary" onPress={p.onAddSelected} isPending={p.busy}>
            {msg.search.addAll}
            <Kbd className="border-on-accent/40 text-on-accent">⇧↵</Kbd>
          </Button>
        )}
      </div>
    )
  }
  return (
    <div className="flex min-h-10 shrink-0 items-center gap-4 border-t border-border px-4 py-2 text-xs text-text-subtle">
      {message ?? (
        <>
          <Hint keys="↑↓">{msg.search.hints.move}</Hint>
          <Hint keys="↵">{msg.search.hints.add}</Hint>
          {p.djLocked || p.playlistName !== undefined ? null : <Hint keys="Alt ↵">{msg.search.hints.next}</Hint>}
          {p.djLocked || p.playlistName !== undefined ? null : <Hint keys="Alt ⇧ ↵">{msg.search.hints.now}</Hint>}
          <Hint keys="Ctrl ↵">{msg.search.hints.multi}</Hint>
          <Hint keys="Esc">{p.variant === 'palette' ? msg.search.hints.close : msg.search.hints.clear}</Hint>
        </>
      )}
    </div>
  )
}
