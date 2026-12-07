import { useState } from 'react'
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { detectUrl, isSpotify } from '@/lib/urlDetect.ts'
import { Button, TextField } from '@/ui/index.ts'

export interface PlaylistUrlDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  /** `import`: a new playlist from the link (with an optional name). `add`: the link's songs go into an existing playlist. */
  mode: 'import' | 'add'
  /** The most songs the link may bring in (the playlist limit, less what is already there). Only used to say so. */
  room: number
  spotifyEnabled: boolean
  /** Does the work; resolves true when it succeeded (the dialog closes), false when it failed (it stays; the error is already toasted). */
  onSubmit: (url: string, name: string) => Promise<boolean>
}

/** What adding this link would do, in a sentence (the dialog's live hint). `null` for text that is not a link. */
function describe(url: string, room: number, spotifyEnabled: boolean): { text: string; ok: boolean } | null {
  const detected = detectUrl(url)
  if (!detected) return null
  const t = msg.playlists.url
  if (isSpotify(detected.kind) && !spotifyEnabled) return { text: msg.search.url.spotifyDisabled, ok: false }
  switch (detected.kind) {
    case 'video':
      return { text: t.video, ok: true }
    case 'playlist':
      return { text: t.playlist(room), ok: true }
    case 'spotifyTrack':
      return { text: t.spotifyTrack, ok: true }
    case 'spotifyList':
      return { text: t.spotifyList(room), ok: true }
    default:
      return { text: t.other, ok: true }
  }
}

/** One link: "import from a link" (the playlists page) and "add from a link" (a playlist's menu). */
export function PlaylistUrlDialog({ isOpen, onOpenChange, ...rest }: PlaylistUrlDialogProps) {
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
        <Dialog className="outline-hidden">{({ close }) => <Form {...rest} close={close} busy={busy} setBusy={setBusy} />}</Dialog>
      </Modal>
    </ModalOverlay>
  )
}

function Form({ mode, room, spotifyEnabled, onSubmit, close, busy, setBusy }: Omit<PlaylistUrlDialogProps, 'isOpen' | 'onOpenChange'> & { close: () => void; busy: boolean; setBusy: (busy: boolean) => void }) {
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const said = describe(url, room, spotifyEnabled)
  const hint = url.trim() === '' ? msg.playlists.url.hint : (said?.text ?? msg.playlists.url.invalid)
  const valid = said?.ok === true

  async function submit() {
    if (!valid || busy) return
    setBusy(true)
    try {
      if (await onSubmit(url.trim(), name.trim())) close()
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
        {mode === 'import' ? msg.playlists.import : msg.playlists.addFromUrl}
      </Heading>
      {/* oxlint-disable-next-line jsx-a11y/no-autofocus */}
      <TextField label={msg.playlists.url.label} value={url} onChange={setUrl} placeholder="https://" description={hint} isInvalid={url.trim() !== '' && !valid} autoFocus />
      {mode === 'import' ? <TextField label={msg.playlists.url.nameLabel} value={name} onChange={setName} maxLength={100} description={msg.playlists.url.nameHint} /> : null}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" isDisabled={busy} onPress={close}>
          {msg.common.cancel}
        </Button>
        <Button type="submit" variant="primary" isDisabled={!valid} isPending={busy}>
          {mode === 'import' ? msg.playlists.url.importAction : msg.playlists.url.addAction}
        </Button>
      </div>
    </form>
  )
}
