import { CheckIcon, CircleNotchIcon, DotsThreeIcon, HeartIcon } from '@phosphor-icons/react'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import type { SearchResult } from '@/types.ts'
import { TrackOption } from '@/ui/index.ts'
import { CoverPreview } from './CoverPreview.tsx'

export interface ResultRowProps {
  result: SearchResult
  /** Picked for a bulk add. */
  selected: boolean
  /** The track is playing or already waiting in the queue. */
  queued: boolean
  /** Added a moment ago (shown for 3 seconds, then the queued badge takes over). */
  added: boolean
  /** An add for this row is in flight. */
  pending: boolean
  /** Adding is not allowed right now (permission or connection): the checkbox is off too. */
  addDisabled: boolean
  onAdd: () => void
  /** The "more" button was pressed: the host opens the add-where menu next to `anchor`. */
  /** Omitted in playlist mode: there is no add-where menu. */
  onOpenMenu?: (anchor: HTMLElement) => void
  /** What the badge says for a track already there (default: in the queue). */
  badge?: string
  liked?: boolean
  onToggleLike?: () => void
  onToggle: () => void
}

/** What a row says at its end: just added, already queued, or nothing. Fixed width so rows do not shift. */
function Status({ queued, added, pending, badge }: Pick<ResultRowProps, 'queued' | 'added' | 'pending' | 'badge'>) {
  return (
    <span className="flex min-w-16 justify-end text-xs">
      {pending ? (
        <>
          <CircleNotchIcon aria-hidden className="size-4 animate-spin text-text-muted" />
          <span className="sr-only">{msg.search.adding}</span>
        </>
      ) : added ? (
        <span className="flex items-center gap-1 font-medium text-success">
          {msg.search.addedMark}
          <CheckIcon aria-hidden weight="bold" className="size-3.5" />
        </span>
      ) : queued ? (
        <span className="rounded-xs bg-surface-3 px-1.5 py-0.5 text-text-muted">{badge ?? msg.common.queueBadge}</span>
      ) : null}
    </span>
  )
}

/**
 * The "more" button: opens the add-where menu (add at the end, play next, play now), which the search view owns. Mouse
 * only, like the checkbox: an option may not contain a focusable control (axe: nested-interactive), so this is a plain
 * element. The keyboard has Enter (end), Alt+Enter (next) and Alt+Shift+Enter (now) in the search input.
 */
function MoreButton({ title, onOpen }: { title: string; onOpen: (anchor: HTMLElement) => void }) {
  return (
    <span aria-hidden onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} className="flex">
      <span
        aria-hidden
        data-more
        title={msg.search.rowMenu(title)}
        onClick={(e) => onOpen(e.currentTarget)}
        className={cn(
          'flex size-7 cursor-default items-center justify-center rounded-sm text-lg text-text-muted hover:bg-surface-3 hover:text-text',
          'opacity-0 group-data-hovered:opacity-100 pointer-coarse:opacity-100',
        )}
      >
        <DotsThreeIcon weight="bold" />
      </span>
    </span>
  )
}

/** Mouse-only plain element for liking inside an option (axe: nested-interactive). */
function LikeSpot({ liked, title, onToggle }: { liked: boolean; title: string; onToggle: () => void }) {
  return (
    <span aria-hidden onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} className="flex">
      <span
        aria-hidden
        data-like={liked ? 'true' : 'false'}
        title={liked ? msg.favorites.unlike(title) : msg.favorites.like(title)}
        onClick={onToggle}
        className={cn(
          'flex size-7 cursor-default items-center justify-center rounded-sm text-md transition-colors hover:bg-surface-3',
          liked ? 'text-accent-text' : 'text-text-muted opacity-0 group-data-hovered:opacity-100 pointer-coarse:opacity-100',
        )}
      >
        <HeartIcon weight={liked ? 'fill' : 'regular'} />
      </span>
    </span>
  )
}

/**
 * One search result: checkbox, 40px cover (hover for a large preview), title, channel, duration and a
 * status. Clicking the row adds it; the checkbox only selects. Both are mouse paths: with the
 * keyboard, focus stays in the search input and Enter / Ctrl+Enter do the same (see SearchView).
 */
export function ResultRow({ result, selected, queued, added, pending, addDisabled, onAdd, onOpenMenu, badge, liked = false, onToggleLike, onToggle }: ResultRowProps) {
  return (
    <TrackOption
      id={result.id}
      title={result.title}
      subtitle={result.channel}
      cover={result.thumbnailUrl}
      durationMs={result.durationMs}
      isMarked={selected}
      isPending={pending}
      onAction={onAdd}
      renderCover={(cover) => (
        <CoverPreview src={result.thumbnailUrl} title={result.title}>
          {cover}
        </CoverPreview>
      )}
      leading={
        // Mouse only, and not a real checkbox: an option may not contain interactive controls. With the
        // keyboard, Ctrl+Enter toggles the highlighted row; the state is announced as part of the row.
        <span
          aria-hidden
          data-checkbox
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            if (!addDisabled) onToggle()
          }}
          className="flex size-8 shrink-0 items-center justify-center"
        >
          <span
            className={cn(
              'flex size-4 items-center justify-center rounded-xs border transition-colors',
              selected ? 'border-accent bg-accent text-on-accent' : 'border-border-strong text-transparent',
              addDisabled && 'opacity-40',
            )}
          >
            <CheckIcon weight="bold" className="size-3" />
          </span>
        </span>
      }
      trailing={
        <>
          {selected ? <span className="sr-only">{msg.search.selectedState}</span> : null}
          <Status queued={queued} added={added} pending={pending} badge={badge} />
          {onToggleLike ? <LikeSpot liked={liked} title={result.title} onToggle={onToggleLike} /> : null}
          {onOpenMenu ? <MoreButton title={result.title} onOpen={onOpenMenu} /> : null}
        </>
      }
    />
  )
}
