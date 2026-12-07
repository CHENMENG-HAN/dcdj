import type { ReactNode } from 'react'
import { Dialog, Modal, ModalOverlay } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'

export interface FullScreenOverlayProps {
  'aria-label': string
  'data-testid'?: string
  'data-scheme'?: 'dark' | 'light'
  onClose: () => void
  className?: string
  children: ReactNode
}

/**
 * Full-viewport modal dialog used by full-screen stages (e.g. FullScreenQuiz):
 * traps focus, closes on Esc, and sits on the `--z-fullscreen` layer.
 */
export function FullScreenOverlay({ 'aria-label': label, 'data-testid': testId, 'data-scheme': scheme, onClose, className, children }: FullScreenOverlayProps) {
  return (
    <ModalOverlay isOpen onOpenChange={(open) => !open && onClose()} className="fixed inset-0 z-(--z-fullscreen)">
      <Modal className="size-full outline-hidden">
        <Dialog
          data-testid={testId}
          aria-label={label}
          data-scheme={scheme}
          className={cn('relative flex size-full overflow-hidden text-text outline-hidden', className)}
        >
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
