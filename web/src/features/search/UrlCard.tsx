import { CheckIcon, LinkSimpleIcon, PlaylistIcon, SpotifyLogoIcon, YoutubeLogoIcon } from '@phosphor-icons/react'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { Button, Kbd } from '@/ui/index.ts'
import { isSpotify, type DetectedUrl } from '@/lib/urlDetect.ts'

export interface UrlCardProps {
  detected: DetectedUrl
  /** The video is already playing or queued (only known for single videos). */
  queued: boolean
  /** Added a moment ago. */
  added: boolean
  /** An add is in flight. */
  pending: boolean
  /** Why adding is off, if it is. */
  blockedReason: string | null
  /** The server can resolve Spotify links. Without it a Spotify card is shown disabled, with no add action. */
  spotifyEnabled?: boolean
  /** Playlist mode: the badge and the button say "in the playlist" / "add to playlist", and no Enter hint of placements. */
  inPlaylist?: boolean
  onAdd: () => void
}

const ICONS = { video: YoutubeLogoIcon, playlist: PlaylistIcon, spotifyTrack: SpotifyLogoIcon, spotifyList: SpotifyLogoIcon, other: LinkSimpleIcon } as const

/** Shown instead of results when the input is a link: nothing is searched, the link is added as is (section 7.3). */
export function UrlCard({ detected, queued, added, pending, blockedReason, spotifyEnabled = false, inPlaylist = false, onAdd }: UrlCardProps) {
  const Icon = ICONS[detected.kind]
  const label = inPlaylist ? msg.search.addUrlToPlaylist : msg.search.url[detected.kind]
  const unavailable = isSpotify(detected.kind) && !spotifyEnabled
  const note = unavailable
    ? msg.search.url.spotifyDisabled
    : detected.kind === 'playlist'
      ? msg.search.url.playlistNote
      : detected.kind === 'spotifyList'
        ? msg.search.url.spotifyListNote
        : detected.kind === 'other'
          ? msg.search.url.otherNote
          : undefined
  return (
    <section aria-label={label} className={cn('flex items-center gap-3 rounded-lg border border-border bg-surface-1 p-3', unavailable && 'opacity-70')}>
      <div aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-2 text-xl text-text-muted">
        <Icon />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-md text-text" title={detected.url}>
          {detected.url}
        </p>
        <p className="truncate text-sm text-text-muted">
          {queued ? <span className="mr-2 rounded-xs bg-surface-3 px-1.5 py-0.5 text-xs">{inPlaylist ? msg.search.inPlaylistBadge : msg.common.queueBadge}</span> : null}
          {note}
        </p>
      </div>
      {unavailable ? null : (
      <Button variant="primary" onPress={onAdd} isDisabled={blockedReason !== null || added} isPending={pending}>
        {added ? (
          <>
            {msg.search.addedMark}
            <CheckIcon aria-hidden weight="bold" className="size-4" />
          </>
        ) : (
          <>
            {label}
            <Kbd className="border-on-accent/40 text-on-accent">↵</Kbd>
          </>
        )}
      </Button>
      )}
    </section>
  )
}
