import { useState } from 'react'
import { UsersThreeIcon, WarningIcon } from '@phosphor-icons/react'
import { Link } from 'react-aria-components'
import type { GuildRole, GuildSettings } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { settingsPath } from '@/router.ts'
import { cn } from '@/lib/utils.ts'
import type { Guild } from '@/types.ts'
import { EmptyState, ErrorState, GuildIcon, Select, type SelectOption, Skeleton, Slider, Switch } from '@/ui/index.ts'
import { focusRing } from '@/ui/styles.ts'
import { IDLE_CHOICES_SECONDS } from './limits.ts'
import { SettingRow } from './SettingRow.tsx'
import { useGuildSettings, type GuildSettingsApi } from './useGuildSettings.ts'

const NO_ROLE = 'none'

/** A role's colour as CSS. Discord's 0 means "no colour". */
const roleColor = (color: number): string | undefined => (color > 0 ? `#${color.toString(16).padStart(6, '0')}` : undefined)

function RoleDot({ color }: { color: number }) {
  const css = roleColor(color)
  return <span aria-hidden data-role-dot className={cn('size-3 shrink-0 rounded-full', css ? undefined : 'bg-text-subtle')} style={css ? { backgroundColor: css } : undefined} />
}

const idleLabel = (seconds: number): string =>
  seconds % 60 === 0 ? msg.settings.server.idle.minutes(seconds / 60) : msg.settings.server.idle.seconds(seconds)

/** Picks which server to configure, for when the page was opened without one. */
function GuildChooser({ guilds }: { guilds: readonly Guild[] }) {
  if (guilds.length === 0) {
    return <EmptyState icon={<UsersThreeIcon />} title={msg.guilds.emptyTitle} description={msg.guilds.emptyDescription} />
  }
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold text-text">{msg.settings.server.pickTitle}</h2>
        <p className="text-sm text-text-muted">{msg.settings.server.pickDescription}</p>
      </div>
      <ul aria-label={msg.guilds.listLabel} className="flex flex-col gap-2">
        {guilds.map((g) => (
          <li key={g.id}>
            <Link
              href={settingsPath('server', g.id)}
              className={cn(
                'flex items-center gap-3 rounded-lg border border-border bg-surface-1 p-3 transition-colors',
                'data-hovered:bg-surface-2 data-pressed:bg-surface-3',
                focusRing,
              )}
            >
              <GuildIcon name={g.name} iconUrl={g.iconUrl} className="size-10 rounded-lg" />
              <span className="min-w-0 flex-1 truncate text-md text-text" title={g.name}>
                {g.name}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

interface ServerFormProps {
  guildId: string
  guilds: readonly Guild[]
  onPickGuild: (guildId: string) => void
  api: GuildSettingsApi
}

/** The settings of one server. Immediate save per control; read-only without Manage Server. */
function ServerForm({ guildId, guilds, onPickGuild, api }: ServerFormProps) {
  const { state, update, retry } = useGuildSettings(guildId, api)
  // The slider's value while it is being dragged; it is saved when the drag ends.
  const [volumeDraft, setVolumeDraft] = useState<number | null>(null)

  const picker =
    guilds.length > 1 ? (
      <div className="flex items-center gap-3">
        <span id="settings-guild-label" className="text-sm text-text-muted">
          {msg.settings.server.guildLabel}
        </span>
        <Select
          aria-labelledby="settings-guild-label"
          className="w-64 max-w-full"
          options={guilds.map((g) => ({ id: g.id, label: g.name, leading: <GuildIcon name={g.name} iconUrl={g.iconUrl} className="size-5 rounded-xs text-xs" /> }))}
          value={guildId}
          onChange={onPickGuild}
        />
      </div>
    ) : null

  if (state.status === 'loading') {
    return (
      <div className="flex flex-col gap-4">
        {picker}
        <div aria-busy="true" aria-label={msg.common.loading} className="flex flex-col gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div className="flex flex-col gap-4">
        {picker}
        <ErrorState title={msg.settings.server.loadFailed} description={state.message} onRetry={retry} />
      </div>
    )
  }

  const { settings, canEdit, roles } = state.view
  const t = msg.settings.server
  const editable = canEdit
  const set = (patch: Partial<GuildSettings>) => void update(patch)

  const roleOptions: SelectOption[] = [
    { id: NO_ROLE, label: t.dj.roleNone },
    ...roles.map((r: GuildRole) => ({ id: r.id, label: r.name, leading: <RoleDot color={r.color} /> })),
  ]
  const roleValue = settings.djRoleId !== null && roles.some((r) => r.id === settings.djRoleId) ? settings.djRoleId : NO_ROLE

  const idleSeconds = settings.idleLeaveSeconds
  const idleOptions: SelectOption[] = [
    ...(IDLE_CHOICES_SECONDS.some((s) => s === idleSeconds) ? [] : [{ id: String(idleSeconds), label: idleLabel(idleSeconds) }]),
    ...IDLE_CHOICES_SECONDS.map((s) => ({ id: String(s), label: idleLabel(s) })),
  ].sort((a, b) => Number(a.id) - Number(b.id))

  const volume = volumeDraft ?? settings.defaultVolume

  return (
    <div className="flex flex-col gap-4">
      {picker}
      {editable ? null : (
        <p role="status" className="flex items-center gap-2 text-sm text-text">
          <WarningIcon aria-hidden weight="fill" className="size-4 shrink-0 text-warning" />
          {t.readOnly}
        </p>
      )}
      <div className="divide-y divide-border rounded-lg border border-border bg-surface-1 px-4">
        <SettingRow label={t.dj.label} description={t.dj.description}>
          {(ids) => <Switch {...ids} isDisabled={!editable} isSelected={settings.djEnabled} onChange={(on) => set({ djEnabled: on })} />}
        </SettingRow>
        <SettingRow label={t.dj.roleLabel} description={t.dj.roleDescription} warning={settings.djEnabled && settings.djRoleId === null ? t.dj.noRoleWarning : null}>
          {(ids) => (
            <Select
              {...ids}
              className="w-56 max-sm:w-full"
              isDisabled={!editable || !settings.djEnabled}
              options={roleOptions}
              value={roleValue}
              onChange={(id) => set({ djRoleId: id === NO_ROLE ? null : id })}
            />
          )}
        </SettingRow>
        <SettingRow label={t.autoplay.label} description={t.autoplay.description}>
          {(ids) => <Switch {...ids} isDisabled={!editable} isSelected={settings.autoplay} onChange={(on) => set({ autoplay: on })} />}
        </SettingRow>
        <SettingRow label={t.volume.label} description={t.volume.description}>
          {() => (
            <>
              <Slider
                aria-label={t.volume.label}
                aria-valuetext={t.volume.valueText(volume)}
                className="w-40 max-sm:flex-1"
                isDisabled={!editable}
                minValue={0}
                maxValue={150}
                step={1}
                value={volume}
                onChange={setVolumeDraft}
                onChangeEnd={(v) => {
                  setVolumeDraft(null)
                  if (v !== settings.defaultVolume) set({ defaultVolume: v })
                }}
              />
              <span aria-hidden className="w-10 text-right text-sm text-text-muted tabular-nums">
                {volume}%
              </span>
            </>
          )}
        </SettingRow>
        <SettingRow label={t.idle.label} description={t.idle.description}>
          {(ids) => (
            <Select
              {...ids}
              className="w-40 max-sm:w-full"
              isDisabled={!editable}
              options={idleOptions}
              value={String(idleSeconds)}
              onChange={(id) => set({ idleLeaveSeconds: Number(id) })}
            />
          )}
        </SettingRow>
        <SettingRow label={t.loudnorm.label} description={t.loudnorm.description}>
          {(ids) => <Switch {...ids} isDisabled={!editable} isSelected={settings.loudnorm} onChange={(on) => set({ loudnorm: on })} />}
        </SettingRow>
        <SettingRow label={t.showRequesterChart.label} description={t.showRequesterChart.description}>
          {(ids) => <Switch {...ids} isDisabled={!editable} isSelected={settings.showRequesterChart} onChange={(on) => set({ showRequesterChart: on })} />}
        </SettingRow>
      </div>
    </div>
  )
}

export interface ServerTabProps {
  /** The server being configured; without one the tab asks which. */
  guildId?: string
  guilds: readonly Guild[]
  onPickGuild: (guildId: string) => void
  api: GuildSettingsApi
}

export function ServerTab({ guildId, guilds, onPickGuild, api }: ServerTabProps) {
  if (!guildId) return <GuildChooser guilds={guilds} />
  return <ServerForm key={guildId} guildId={guildId} guilds={guilds} onPickGuild={onPickGuild} api={api} />
}
