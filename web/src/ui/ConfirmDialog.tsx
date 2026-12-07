import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { Button } from './Button.tsx'

export interface ConfirmDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  /** `danger` for something that cannot be undone: the confirm button is drawn in the danger colour. */
  tone?: 'default' | 'danger'
  /** The confirmed action is running: the button shows busy and the dialog cannot be dismissed meanwhile. */
  isPending?: boolean
  onConfirm: () => void
}

/**
 * A yes/no question in a modal alert dialog. Focus starts on Cancel (the safe answer); Esc and a click outside cancel.
 * The confirm button does not close the dialog by itself: the host closes it when the work is done.
 */
export function ConfirmDialog({ isOpen, onOpenChange, title, description, confirmLabel, tone = 'default', isPending, onConfirm }: ConfirmDialogProps) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable={!isPending}
      isKeyboardDismissDisabled={isPending}
      className="animate-ui-in fixed inset-0 z-(--z-dialog) flex items-center justify-center bg-bg/60 px-4"
    >
      <Modal className="w-full max-w-sm rounded-lg bg-overlay p-5 shadow-popover outline-hidden">
        <Dialog role="alertdialog" className="flex flex-col gap-4 outline-hidden">
          {({ close }) => (
            <>
              <Heading slot="title" className="text-lg font-semibold text-text">
                {title}
              </Heading>
              <p className="text-md text-text-muted">{description}</p>
              <div className="flex justify-end gap-2">
                {/* The safe answer takes focus first. */}
                {/* oxlint-disable-next-line jsx-a11y/no-autofocus */}
                <Button variant="ghost" autoFocus isDisabled={isPending} onPress={close}>
                  {msg.common.cancel}
                </Button>
                <Button variant={tone === 'danger' ? 'danger' : 'primary'} isPending={isPending} onPress={onConfirm}>
                  {confirmLabel}
                </Button>
              </div>
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
