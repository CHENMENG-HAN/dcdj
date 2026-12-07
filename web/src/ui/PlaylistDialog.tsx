import { useState, type ReactNode } from 'react'
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { Button } from './Button.tsx'
import { TextField } from './TextField.tsx'

/** The limits the server enforces on a playlist's text (DESIGN.md section 6.3). */
export const PLAYLIST_NAME_MAX = 100
export const PLAYLIST_DESCRIPTION_MAX = 500

export interface PlaylistFormValues {
  /** Trimmed, 1..100 characters. */
  name: string
  /** Trimmed; empty when the dialog has no description field. */
  description: string
}

export interface PlaylistDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  title: string
  confirmLabel: string
  initialName?: string
  /** Adds the description box (and starts it with this text). Without it the dialog only asks for a name. */
  initialDescription?: string
  /** Something to say above the fields, e.g. which songs are going in. */
  note?: ReactNode
  /** Does the work; resolves true when it succeeded (the dialog closes) and false when it failed (it stays, the error is already toasted). */
  onSubmit: (values: PlaylistFormValues) => Promise<boolean>
}

/** A name (and optionally a description) in a modal form: new playlist, rename, edit, "save the queue as a playlist". */
export function PlaylistDialog({ isOpen, onOpenChange, ...rest }: PlaylistDialogProps) {
  const [busy, setBusy] = useState(false)
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      className="animate-ui-in fixed inset-0 z-(--z-dialog) flex items-center justify-center bg-bg/60 px-4"
    >
      <Modal className="w-full max-w-md rounded-lg bg-overlay p-5 shadow-popover outline-hidden">
        <Dialog className="outline-hidden">
          {({ close }) => <Form {...rest} close={close} busy={busy} setBusy={setBusy} />}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

function Form({ title, confirmLabel, initialName = '', initialDescription, note, onSubmit, close, busy, setBusy }: Omit<PlaylistDialogProps, 'isOpen' | 'onOpenChange'> & { close: () => void; busy: boolean; setBusy: (busy: boolean) => void }) {
  // The dialog's content only exists while it is open, so these start fresh each time.
  const [name, setName] = useState(initialName)
  const [description, setDescription] = useState(initialDescription ?? '')
  const withDescription = initialDescription !== undefined
  const valid = name.trim().length > 0

  async function submit() {
    if (!valid || busy) return
    setBusy(true)
    try {
      if (await onSubmit({ name: name.trim(), description: withDescription ? description.trim() : '' })) close()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Heading slot="title" className="text-lg font-semibold text-text">
        {title}
      </Heading>
      {note ? <p className="text-md text-text-muted">{note}</p> : null}
      {/* The name is what the dialog is for: typing starts there. */}
      {/* oxlint-disable-next-line jsx-a11y/no-autofocus */}
      <TextField label={msg.playlists.dialog.name} value={name} onChange={setName} maxLength={PLAYLIST_NAME_MAX} autoFocus />
      {withDescription ? <TextField label={msg.playlists.dialog.description} value={description} onChange={setDescription} maxLength={PLAYLIST_DESCRIPTION_MAX} multiline /> : null}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" isDisabled={busy} onPress={close}>
          {msg.common.cancel}
        </Button>
        <Button type="submit" variant="primary" isDisabled={!valid} isPending={busy}>
          {confirmLabel}
        </Button>
      </div>
    </form>
  )
}
