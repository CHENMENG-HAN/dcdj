import { useState } from 'react'
import { CheckIcon } from '@phosphor-icons/react'
import { Checkbox, CheckboxGroup, Dialog, Heading, Label, Modal, ModalOverlay, Text } from 'react-aria-components'
import type { OwnPlaylistSummary } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import type { Guild } from '@/types.ts'
import { Button } from './Button.tsx'
import { GuildIcon } from './GuildIcon.tsx'
import { focusRing } from './styles.ts'
import { toast } from './Toast.tsx'

export interface ShareDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  /** The playlist (or favorites collection) being shared (the dialog is only meaningful while there is one). */
  playlist: Pick<OwnPlaylistSummary, 'id' | 'name' | 'sharedGuildIds'> | undefined
  /** The servers the viewer and the bot share: the choices. */
  guilds: readonly Guild[]
  /** Persists the chosen server ids and resolves the stored list (or undefined on error). */
  onSave?: (guildIds: string[]) => Promise<string[] | undefined>
}

/** "Sharing…" (docs/features/playlists-and-favorites.md): which of the viewer's servers can see, play and copy this playlist or liked songs collection. */
export function ShareDialog({ isOpen, onOpenChange, playlist, guilds, onSave }: ShareDialogProps) {
  const [busy, setBusy] = useState(false)
  return (
    <ModalOverlay
      isOpen={isOpen && playlist !== undefined}
      onOpenChange={onOpenChange}
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      className="animate-ui-in fixed inset-0 z-(--z-dialog) flex items-center justify-center bg-bg/60 px-4"
    >
      <Modal className="w-full max-w-md rounded-lg bg-overlay p-5 shadow-popover outline-hidden">
        <Dialog className="outline-hidden">
          {({ close }) => (playlist ? <Form playlist={playlist} guilds={guilds} busy={busy} setBusy={setBusy} close={close} onSave={onSave} /> : null)}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

function Form({
  playlist,
  guilds,
  busy,
  setBusy,
  close,
  onSave,
}: {
  playlist: NonNullable<ShareDialogProps['playlist']>
  guilds: readonly Guild[]
  busy: boolean
  setBusy: (busy: boolean) => void
  close: () => void
  onSave?: (guildIds: string[]) => Promise<string[] | undefined>
}) {
  // The content only exists while the dialog is open, so this starts from the stored choice each time.
  const [selected, setSelected] = useState<string[]>(() => playlist.sharedGuildIds.filter((id) => guilds.some((g) => g.id === id)))

  async function save() {
    if (busy || !onSave) return
    setBusy(true)
    try {
      // A server the playlist is shared to but the list does not show (the viewer or the bot left it) is sent back as it was.
      const hidden = playlist.sharedGuildIds.filter((id) => !guilds.some((g) => g.id === id))
      const stored = await onSave([...selected, ...hidden])
      if (!stored) return
      toast.success(stored.length > 0 ? msg.playlists.sharedToast(stored.length) : msg.playlists.unsharedToast)
      close()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <Heading slot="title" className="text-lg font-semibold text-text">
        {msg.playlists.shareDialog.title}
        <span className="block truncate text-sm font-normal text-text-muted" title={playlist.name}>
          {playlist.name}
        </span>
      </Heading>
      {guilds.length === 0 ? (
        <p className="text-md text-text-muted">{msg.playlists.shareDialog.noServers}</p>
      ) : (
        <CheckboxGroup value={selected} onChange={setSelected} isDisabled={busy} className="flex flex-col gap-2">
          <Label className="sr-only">{msg.playlists.shareDialog.serversLabel}</Label>
          <Text slot="description" className="text-md text-text-muted">
            {msg.playlists.shareDialog.description}
          </Text>
          <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
            {guilds.map((g) => (
              <Checkbox key={g.id} value={g.id} className={`group flex h-10 cursor-default items-center gap-3 rounded-md px-2 text-md text-text data-hovered:bg-surface-2 data-disabled:opacity-50 ${focusRing}`}>
                <span
                  aria-hidden
                  className="flex size-5 shrink-0 items-center justify-center rounded-xs border border-border-strong text-on-accent transition-colors group-data-selected:border-accent group-data-selected:bg-accent"
                >
                  <CheckIcon weight="bold" className="size-3.5 opacity-0 group-data-selected:opacity-100" />
                </span>
                <GuildIcon name={g.name} iconUrl={g.iconUrl} className="size-6 rounded-md text-xs" />
                <span className="min-w-0 flex-1 truncate" title={g.name}>
                  {g.name}
                </span>
              </Checkbox>
            ))}
          </div>
        </CheckboxGroup>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" isDisabled={busy} onPress={close}>
          {msg.common.cancel}
        </Button>
        <Button type="submit" variant="primary" isPending={busy}>
          {msg.playlists.shareDialog.save}
        </Button>
      </div>
    </form>
  )
}
