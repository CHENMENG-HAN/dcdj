import { Dialog, Modal, ModalOverlay } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { SearchPanel, type SearchHostProps } from './SearchPanel.tsx'

export interface CommandPaletteProps extends SearchHostProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * The search palette (DESIGN.md "Search and command palette"): a modal 640px wide and at most 70vh tall, 12vh from
 * the top. The panel is unmounted while closed, so each opening starts with an empty input; the
 * guild page's cache keeps repeated searches instant.
 */
export function CommandPalette({ isOpen, onOpenChange, ...host }: CommandPaletteProps) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="animate-ui-in fixed inset-0 z-(--z-dialog) flex items-start justify-center bg-bg/60 px-4 pt-(--palette-top)"
    >
      <Modal className="flex max-h-(--palette-max-h) w-160 max-w-full flex-col overflow-hidden rounded-lg bg-overlay shadow-popover outline-hidden">
        <Dialog aria-label={msg.search.dialog} className="flex min-h-0 flex-1 flex-col outline-hidden">
          <SearchPanel variant="palette" autoFocus onEscape={() => onOpenChange(false)} {...host} />
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
