import { useId, useState } from 'react'
import { SignOutIcon, StopIcon } from '@phosphor-icons/react'
import type { AdminDefaults, AdminGuild, AdminLimits, AdminView } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { toast, Button, ConfirmDialog, ErrorState, GuildIcon, NumberField, Skeleton } from '@/ui/index.ts'
import { ADMIN_RANGES } from './limits.ts'
import { SettingRow, SettingsSection } from './SettingRow.tsx'
import { useAdmin, type AdminApi } from './useAdmin.ts'

type Field = keyof typeof ADMIN_RANGES
type Draft = Record<Field, number>

const toDraft = (view: AdminView): Draft => ({ ...view.limits, ...view.defaults })
const inRange = (field: Field, value: number): boolean => {
  const [min, max] = ADMIN_RANGES[field]
  return Number.isInteger(value) && value >= min && value <= max
}

function InfoRow({ label, children }: { label: string; children: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <dt className="text-md text-text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-md text-text tabular-nums" title={children}>
        {children}
      </dd>
    </div>
  )
}

function InfoCard({ info }: { info: AdminView['info'] }) {
  const t = msg.settings.system.info
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-lg font-semibold text-text">
        {t.title}
      </h2>
      <dl className="divide-y divide-border rounded-lg border border-border bg-surface-1 px-4">
        <InfoRow label={t.bot}>{info.botVersion}</InfoRow>
        <InfoRow label={t.music}>{info.musicVersion}</InfoRow>
        <InfoRow label={t.ytdlp}>{info.ytdlpVersion}</InfoRow>
        <InfoRow label={t.spotify}>{info.spotify ? t.spotifyOn : t.spotifyOff}</InfoRow>
        <InfoRow label={t.scope}>{info.commandScope === 'global' ? t.scopeGlobal : t.scopeGuild}</InfoRow>
      </dl>
    </section>
  )
}

interface LimitsFormProps {
  view: AdminView
  save: (body: { limits?: Partial<AdminLimits>; defaults?: Partial<AdminDefaults> }) => Promise<boolean>
}

/**
 * Limits and defaults: numbers checked against their ranges, saved together with a Save button. A number box commits on
 * blur, so Save is only off while something is invalid, never because nothing changed: pressing it blurs the box first,
 * and a button that is disabled at that moment would swallow the click.
 */
function LimitsForm({ view, save }: LimitsFormProps) {
  const t = msg.settings.system
  const saved = toDraft(view)
  const [draft, setDraft] = useState<Draft>(saved)
  const [pending, setPending] = useState(false)

  const invalid = (Object.keys(ADMIN_RANGES) as Field[]).filter((f) => !inRange(f, draft[f]))
  const changed = (Object.keys(ADMIN_RANGES) as Field[]).filter((f) => draft[f] !== saved[f])

  async function submit() {
    if (invalid.length > 0 || changed.length === 0 || pending) return
    const limits: Partial<AdminLimits> = {}
    const defaults: Partial<AdminDefaults> = {}
    for (const f of changed) {
      if (f === 'idleLeaveSeconds' || f === 'defaultVolume') defaults[f] = draft[f]
      else limits[f] = draft[f]
    }
    setPending(true)
    const ok = await save({ ...(Object.keys(limits).length > 0 ? { limits } : {}), ...(Object.keys(defaults).length > 0 ? { defaults } : {}) })
    setPending(false)
    if (ok) toast.success(t.saved)
  }

  const field = (f: Field, label: string, unit: string) => (
    <SettingRow label={label}>
      {(ids) => {
        const bad = invalid.includes(f)
        return (
          <div className="flex flex-col items-end gap-1 max-sm:w-full max-sm:items-start">
            <NumberField
              aria-labelledby={ids['aria-labelledby']}
              aria-describedby={bad ? `${ids['aria-labelledby']}-error` : undefined}
              className="w-36"
              suffix={unit}
              value={draft[f]}
              isInvalid={bad}
              onChange={(value) => setDraft((d) => ({ ...d, [f]: value }))}
            />
            {bad ? (
              <p id={`${ids['aria-labelledby']}-error`} className="text-xs text-danger">
                {t.range(ADMIN_RANGES[f][0], ADMIN_RANGES[f][1])}
              </p>
            ) : null}
          </div>
        )
      }}
    </SettingRow>
  )

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <SettingsSection title={t.limits.title} description={t.limits.description}>
        {field('maxQueue', t.limits.maxQueue, t.limits.maxQueueUnit)}
        {field('maxTrackMinutes', t.limits.maxTrackMinutes, t.limits.maxTrackMinutesUnit)}
        {field('maxPlaylistTracks', t.limits.maxPlaylistTracks, t.limits.maxPlaylistTracksUnit)}
        {field('maxPlaylists', t.limits.maxPlaylists, t.limits.maxPlaylistsUnit)}
        {field('maxPlaylistSize', t.limits.maxPlaylistSize, t.limits.maxPlaylistSizeUnit)}
      </SettingsSection>
      <SettingsSection title={t.defaults.title} description={t.defaults.description}>
        {field('idleLeaveSeconds', t.defaults.idleLeaveSeconds, t.defaults.idleLeaveSecondsUnit)}
        {field('defaultVolume', t.defaults.defaultVolume, t.defaults.defaultVolumeUnit)}
      </SettingsSection>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" isDisabled={invalid.length > 0} isPending={pending}>
          {t.save}
        </Button>
      </div>
    </form>
  )
}

interface GuildListProps {
  guilds: readonly AdminGuild[]
  onStop: (guildId: string) => Promise<boolean>
  onLeave: (guildId: string) => Promise<boolean>
}

/** Every server the bot is in, with Stop (halts playback) and Leave (leaves the server: asks first). */
function GuildList({ guilds, onStop, onLeave }: GuildListProps) {
  const t = msg.settings.system.guilds
  const headingId = useId()
  const [leaving, setLeaving] = useState<AdminGuild | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function stop(g: AdminGuild) {
    setBusy(g.id)
    const ok = await onStop(g.id)
    setBusy(null)
    if (ok) toast.success(t.stopped(g.name))
  }

  async function confirmLeave() {
    if (!leaving) return
    const g = leaving
    setBusy(g.id)
    const ok = await onLeave(g.id)
    setBusy(null)
    if (ok) {
      setLeaving(null)
      toast.success(t.left(g.name))
    }
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div>
        <h2 id={headingId} className="text-lg font-semibold text-text">
          {t.title}
        </h2>
        <p className="text-sm text-text-muted">{t.description}</p>
      </div>
      {guilds.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface-1 px-4 py-6 text-center text-md text-text-muted">{t.empty}</p>
      ) : (
        <ul aria-labelledby={headingId} className="divide-y divide-border rounded-lg border border-border bg-surface-1 px-4">
          {guilds.map((g) => (
            <li key={g.id} className="flex items-center gap-3 py-3 max-sm:flex-wrap">
              <GuildIcon name={g.name} iconUrl={g.iconUrl} className="size-10 rounded-lg" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-md font-medium text-text" title={g.name}>
                  {g.name}
                </p>
                <p className="truncate text-sm text-text-muted tabular-nums">
                  {[t.members(g.memberCount), g.connected ? (g.nowPlaying ? msg.guilds.nowPlaying(g.nowPlaying) : t.connected) : t.notConnected].join(' · ')}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button size="sm" aria-label={t.stopOf(g.name)} isDisabled={!g.connected || busy !== null} isPending={busy === g.id && leaving === null} onPress={() => void stop(g)}>
                  <StopIcon aria-hidden className="size-4" weight="fill" />
                  {t.stop}
                </Button>
                <Button size="sm" variant="danger" aria-label={t.leaveOf(g.name)} isDisabled={busy !== null} onPress={() => setLeaving(g)}>
                  <SignOutIcon aria-hidden className="size-4" />
                  {t.leave}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        isOpen={leaving !== null}
        onOpenChange={(open) => !open && setLeaving(null)}
        title={t.leaveTitle(leaving?.name ?? '')}
        description={t.leaveDescription}
        confirmLabel={t.leaveConfirm}
        tone="danger"
        isPending={leaving !== null && busy === leaving.id}
        onConfirm={() => void confirmLeave()}
      />
    </section>
  )
}

/** The bot owner's page: what is running, the limits and defaults, and every server with stop and leave. */
export function SystemTab({ api }: { api: AdminApi }) {
  const { state, save, stop, leave, retry } = useAdmin(api)
  if (state.status === 'loading') {
    return (
      <div aria-busy="true" aria-label={msg.common.loading} className="flex flex-col gap-2">
        <Skeleton className="h-40" />
        <Skeleton className="h-32" />
      </div>
    )
  }
  if (state.status === 'error') return <ErrorState title={msg.settings.system.loadFailed} description={state.message} onRetry={retry} />
  const { view } = state
  return (
    <div className="flex flex-col gap-8">
      <InfoCard info={view.info} />
      {/* The form restarts from what the server stored whenever that changes (after a save). */}
      <LimitsForm key={JSON.stringify([view.limits, view.defaults])} view={view} save={save} />
      <GuildList guilds={view.guilds} onStop={stop} onLeave={leave} />
    </div>
  )
}
