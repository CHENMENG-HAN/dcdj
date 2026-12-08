import { useEffect, useId, useMemo, useState } from 'react'
import { MonitorIcon, MusicNoteIcon, SpeakerHighIcon, UsersIcon } from '@phosphor-icons/react'
import { Focusable } from 'react-aria-components'
import { usePulsingActor } from '@/hooks/usePulsingActor.ts'
import { msg } from '@/i18n/index.ts'
import { formatRoomActivity } from '@/lib/roomActivity.ts'
import { formatRelative } from '@/lib/time.ts'
import { cn } from '@/lib/utils.ts'
import type { Listener, LiveRoomActivity, RoomActivity } from '@/types.ts'
import { EmptyState, MemberAvatar, RoomActivityIcon, Tooltip } from '@/ui/index.ts'
import { focusRing } from '@/ui/styles.ts'

export interface ListenersViewProps {
  listeners: readonly Listener[]
  viewerId: string
  voiceChannelName?: string | null
  requesterId?: string | null
  roomActivities?: readonly RoomActivity[]
  liveActivity?: LiveRoomActivity | null
}

/** Real-time voice channel listeners and room activity log for the full-screen player's Listeners tab (docs/features/room-presence.md). */
export function ListenersView({ listeners, viewerId, voiceChannelName, requesterId, roomActivities, liveActivity }: ListenersViewProps) {
  const activityHeadingId = useId()
  const highlightedActorId = usePulsingActor(liveActivity, 1500)
  const [now, setNow] = useState(() => new Date())
  const activities = useMemo(() => (roomActivities ?? []).slice(0, 20), [roomActivities])
  const hasActivities = activities.length > 0

  useEffect(() => {
    if (!hasActivities) return
    const id = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(id)
  }, [hasActivities])

  // Keep the signed-in viewer at the top while preserving the server's deterministic order for everyone else.
  const ordered = useMemo(() => {
    const self = listeners.find((l) => l.id === viewerId)
    if (!self) return listeners
    return [self, ...listeners.filter((l) => l.id !== viewerId)]
  }, [listeners, viewerId])

  if (ordered.length === 0) {
    return <EmptyState icon={<UsersIcon />} title={msg.listeners.emptyTitle} description={msg.listeners.emptyDescription} className="flex-1 justify-center" />
  }

  const channelLabel = voiceChannelName?.trim() || msg.listeners.voiceChannelFallback

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 px-2 pt-1">
        <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-text-muted">
          <SpeakerHighIcon aria-hidden className="size-4 shrink-0 text-text-subtle" />
          <span className="truncate" title={channelLabel}>
            {channelLabel}
          </span>
        </span>
        <span className="shrink-0 text-xs text-text-subtle tabular-nums">{listeners.length}</span>
      </div>

      <ul aria-label={msg.listeners.list} className="flex flex-col gap-0.5">
        {ordered.map((l) => {
          const mine = l.id === viewerId
          const isRequester = Boolean(requesterId && l.id === requesterId)
          const highlighted = highlightedActorId === l.id
          return (
            <li
              key={l.id}
              aria-current={mine || undefined}
              data-highlighted={highlighted || undefined}
              className={cn(
                'flex h-12 items-center gap-3 rounded-md px-2 transition-colors duration-(--dur-base)',
                highlighted ? 'bg-accent-soft' : mine && 'bg-surface-2',
              )}
            >
              <MemberAvatar member={l} size="lg" requester={isRequester} pulsing={highlighted} />
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate text-md text-text" title={l.name}>
                  {l.name}
                </span>
                {mine ? (
                  <span className="shrink-0 rounded-xs bg-surface-3 px-1.5 py-0.5 text-xs font-medium text-text-muted">
                    {msg.listeners.you}
                  </span>
                ) : null}
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {isRequester ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-xs bg-surface-3 px-1.5 py-0.5 text-xs font-medium text-text-muted">
                    <MusicNoteIcon aria-hidden className="size-3" />
                    {msg.listeners.requested}
                  </span>
                ) : null}
                {l.dj ? (
                  <span className="rounded-xs bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent-text">
                    {msg.listeners.dj}
                  </span>
                ) : null}
                {l.inWeb ? (
                  <Tooltip content={msg.listeners.inWeb}>
                    <Focusable>
                      <span
                        role="img"
                        aria-label={msg.listeners.inWeb}
                        className={cn('flex rounded-xs text-md text-text-subtle', focusRing)}
                      >
                        <MonitorIcon aria-hidden />
                      </span>
                    </Focusable>
                  </Tooltip>
                ) : null}
              </span>
            </li>
          )
        })}
      </ul>

      {hasActivities ? (
        <section aria-labelledby={activityHeadingId} className="flex flex-col gap-2 border-t border-border pt-3">
          <h3 id={activityHeadingId} className="px-2 text-xs font-medium text-text-muted">
            {msg.listeners.activityTitle}
          </h3>
          <ul aria-labelledby={activityHeadingId} className="flex flex-col gap-1">
            {activities.map((item) => {
              const text = formatRoomActivity(item)
              return (
                <li key={item.id} className="flex items-center gap-2 rounded-sm px-2 py-1">
                  <RoomActivityIcon kind={item.kind} className="size-3.5 shrink-0 text-text-subtle" />
                  <span className="min-w-0 flex-1 truncate text-xs text-text-muted" title={text}>
                    {text}
                  </span>
                  <span className="shrink-0 text-xs text-text-subtle tabular-nums">{formatRelative(item.at, now)}</span>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
