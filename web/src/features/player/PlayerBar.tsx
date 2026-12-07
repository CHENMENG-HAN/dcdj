import { useRef, type MouseEvent, type PointerEvent } from 'react'
import { CornersOutIcon, SpeakerHighIcon } from '@phosphor-icons/react'
import { Button as AriaButton, Tooltip as AriaTooltip, TooltipTrigger } from 'react-aria-components'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { usePulsingActor } from '@/hooks/usePulsingActor.ts'
import { useRadioStations } from '@/hooks/useRadioStations.ts'
import { msg } from '@/i18n/index.ts'
import { formatRoomActivity } from '@/lib/roomActivity.ts'
import { shortcutLabel } from '@/lib/shortcuts.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { cn } from '@/lib/utils.ts'
import type { LiveRoomActivity } from '@/types.ts'
import { Button, IconButton, MemberAvatar, RadioMenu, RoomActivityIcon } from '@/ui/index.ts'
import { focusRing } from '@/ui/styles.ts'
import { AutoplayButton } from './AutoplayButton.tsx'
import { PlayerRequester } from './PlayerRequester.tsx'
import { CoverArt } from './CoverArt.tsx'
import { PlayerControls } from './PlayerControls.tsx'
import { ProgressBar } from './ProgressBar.tsx'
import type { PlayerViewProps } from './types.ts'

/** Anything the bar's own click must leave alone: controls keep their behaviour. A slider's root is a role=group, its thumb holds an input. */
const INTERACTIVE = 'button, a, input, select, textarea, label, summary, [role="button"], [role="slider"], [role="group"], [role="link"]'
const isInteractive = (target: EventTarget | null) => target instanceof Element && target.closest(INTERACTIVE) !== null

/** A press that moves farther than this between down and up is a drag, not a click. */
const DRAG_PX = 4

export interface PlayerBarProps extends PlayerViewProps {
  onExpand: () => void
  onOpenListeners?: () => void
  liveActivity?: LiveRoomActivity | null
  /** A quiz game owns the player: every control is off, and the (masked) track cannot be expanded or liked. */
  quizLock?: boolean
}

/** 72px bar along the bottom (DESIGN.md section 4.1): track, controls and progress, expand. */
export function PlayerBar({ player, disabled: blocked, actions, djLocked = false, canSkip = true, onExpand, onOpenListeners, liveActivity = null, quizLock = false }: PlayerBarProps) {
  const { current } = player
  const disabled = blocked || quizLock
  const listeners = player.listeners ?? []
  const listenerCount = listeners.length
  const channelLabel = player.voiceChannelName?.trim() || msg.listeners.voiceChannelFallback
  const latestActivity = player.roomActivities?.[0] ?? null
  const pulsingActorId = usePulsingActor(liveActivity, 1200)
  const stations = useRadioStations()
  const radioOn = Boolean(player.radio)
  // A DJ lock is only worth explaining when nothing else (no permission, no connection) already switches the controls off.
  const djReason = djLocked && !blocked ? msg.dj.only : null
  // A quiz round's length and position would hint at the song (and where its clip starts).
  const durationMs = quizLock ? 0 : (current?.durationMs ?? 0)
  const canExpand = current !== null && !quizLock
  const info = (
    <>
      <CoverArt src={current?.thumbnailUrl} variant="bar" />
      <span className="min-w-0 text-left">
        <span className="block truncate text-lg font-medium text-text" title={quizLock ? msg.quiz.banner : current?.title}>
          {quizLock ? msg.quiz.banner : current ? current.title : msg.player.nothingPlaying}
        </span>
        <span className="block truncate text-sm text-text-muted">
          {current ? quizLock ? msg.quiz.locked : <PlayerRequester track={current} radioOn={radioOn} placeholder /> : msg.player.nothingPlayingHint}
        </span>
      </span>
    </>
  )

  // Where the current press started, and whether it started on a control (a drag from a slider can end on the bar's background).
  const press = useRef<{ x: number; y: number; onControl: boolean } | null>(null)
  const onPointerDown = (e: PointerEvent) => {
    press.current = { x: e.clientX, y: e.clientY, onControl: isInteractive(e.target) }
  }
  // One click handler for the whole bar (DESIGN.md section 4.1). It is a mouse convenience only:
  // the cover/title and expand buttons stay the keyboard path, so the bar itself is not a button.
  const onClick = (e: MouseEvent) => {
    const start = press.current
    press.current = null
    if (!canExpand || isInteractive(e.target) || start?.onControl) return
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > DRAG_PX) return
    if (window.getSelection()?.toString()) return
    onExpand()
  }

  return (
    // Deliberate: a mouse-only shortcut. Keyboard users have the cover/title and expand buttons (see onClick).
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <section
      aria-label={msg.player.region}
      onPointerDownCapture={onPointerDown}
      onClick={onClick}
      className={cn(
        'z-(--z-chrome) flex h-18 shrink-0 items-center gap-4 border-t border-border bg-surface-1 px-4 transition-colors duration-(--dur-fast)',
        canExpand && 'cursor-pointer hover:bg-surface-2/60',
      )}
    >
      <div className="flex w-3/10 min-w-0 items-center gap-2">
        {canExpand ? (
          <>
            <AriaButton
              onPress={onExpand}
              className={cn('flex min-w-0 flex-1 items-center gap-3 rounded-md text-left', focusRing)}
            >
              {info}
            </AriaButton>
            {current && !quizLock ? <LikeButton track={toTrackInput(current)} size="md" /> : null}
          </>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">{info}</div>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col items-center gap-0.5">
        <PlayerControls player={player} disabled={disabled} actions={actions} djLocked={djLocked} canSkip={canSkip} />
        <ProgressBar
          className="max-w-xl"
          positionMs={quizLock ? 0 : player.positionMs}
          durationMs={durationMs}
          disabled={disabled || current === null || djLocked}
          reason={current === null ? null : quizLock ? msg.quiz.locked : djReason}
          onSeek={(ms) => void actions.seek(ms)}
        />
      </div>

      <div className="flex w-3/10 min-w-0 items-center justify-end gap-2">
        {actions.setRadio ? (
          <RadioMenu
            stations={stations}
            stationId={player.radio?.stationId ?? null}
            disabled={disabled}
            djLocked={djLocked}
            onSelect={(id) => void actions.setRadio?.(id)}
            // The capsule is wider than the icon buttons: keep it clear of what follows.
            className={radioOn ? 'mr-3' : undefined}
          />
        ) : null}
        {/* The radio keeps the music going while it is on: autoplay waits, so its toggle steps aside. */}
        {radioOn ? null : <AutoplayButton player={player} disabled={disabled} actions={actions} djLocked={djLocked} />}
        {current !== null && listenerCount > 0 && onOpenListeners ? (
          <TooltipTrigger delay={500} closeDelay={0}>
            <Button
              variant="ghost"
              size="sm"
              onPress={onOpenListeners}
              className="px-1.5 tabular-nums"
            >
              <span aria-hidden className="flex items-center -space-x-1.5">
                {listeners.slice(0, 4).map((l) => (
                  <MemberAvatar
                    key={l.id}
                    member={l}
                    size="md"
                    cutout
                    requester={l.id === current.requestedBy.id}
                    pulsing={pulsingActorId === l.id}
                  />
                ))}
                {listenerCount > 4 ? (
                  <span className="flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-surface-1 bg-surface-2 px-1 text-xs font-medium text-text-muted tabular-nums">
                    {msg.listeners.moreCount(listenerCount - 4)}
                  </span>
                ) : null}
              </span>
              <span className="sr-only">{msg.listeners.open(listenerCount)}</span>
            </Button>
            <AriaTooltip
              placement="top"
              offset={8}
              className="animate-ui-in z-(--z-popover) w-64 rounded-lg border border-border-strong bg-overlay p-3 text-xs text-text shadow-popover"
            >
              <div className="flex items-center justify-between gap-2 pb-2">
                <span className="flex min-w-0 items-center gap-1.5 font-medium text-text">
                  <SpeakerHighIcon aria-hidden className="size-3.5 shrink-0 text-text-muted" />
                  <span className="truncate" title={channelLabel}>
                    {channelLabel}
                  </span>
                </span>
                <span className="shrink-0 text-text-muted tabular-nums">{msg.listeners.count(listenerCount)}</span>
              </div>
              <div className="flex flex-col gap-1 border-t border-border pt-2">
                {listeners.map((l) => (
                  <div key={l.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-text">{l.name}</span>
                    <span className="shrink-0 text-text-subtle">
                      {l.inWeb ? msg.listeners.statusWeb : msg.listeners.statusVoice}
                    </span>
                  </div>
                ))}
              </div>
              {latestActivity ? (
                <div className="mt-2 flex items-center gap-1.5 border-t border-border pt-2 text-text-muted">
                  <RoomActivityIcon kind={latestActivity.kind} className="size-3.5 shrink-0 text-text-subtle" />
                  <span className="min-w-0 truncate">{formatRoomActivity(latestActivity)}</span>
                </div>
              ) : null}
            </AriaTooltip>
          </TooltipTrigger>
        ) : null}
        <IconButton
          isDisabled={!canExpand}
          aria-label={msg.player.expand}
          shortcut={shortcutLabel('fullscreen')}
          onPress={onExpand}
        >
          <CornersOutIcon aria-hidden />
        </IconButton>
      </div>
    </section>
  )
}
