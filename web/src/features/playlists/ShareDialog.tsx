import { playlistOps } from '@/hooks/playlistOps.ts'
import { ShareDialog as UiShareDialog, type ShareDialogProps as UiShareDialogProps } from '@/ui/ShareDialog.tsx'

export type ShareDialogProps = UiShareDialogProps

/** "Sharing…" (DESIGN.md section 6.5): which of the viewer's servers can see, play and copy this playlist. */
export function ShareDialog({ playlist, onSave, ...rest }: ShareDialogProps) {
  return (
    <UiShareDialog
      {...rest}
      playlist={playlist}
      onSave={onSave ?? (playlist ? (ids) => playlistOps.setShares(playlist.id, ids) : undefined)}
    />
  )
}
