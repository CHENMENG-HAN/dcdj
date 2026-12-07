import { XIcon } from '@phosphor-icons/react'
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { SHORTCUTS, type ShortcutGroup } from '@/lib/shortcuts.ts'
import { IconButton, Kbd } from '@/ui/index.ts'

const GROUPS: ShortcutGroup[] = ['playback', 'queue', 'view']

export interface HelpPanelProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
}

/** `?` panel: every implemented shortcut, from the same table the key handler and tooltips use. */
export function HelpPanel({ isOpen, onOpenChange }: HelpPanelProps) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="animate-ui-in fixed inset-0 z-(--z-dialog) flex items-center justify-center bg-bg/60 p-6"
    >
      <Modal className="max-h-full w-full max-w-md overflow-y-auto rounded-lg bg-overlay shadow-popover outline-hidden">
        <Dialog className="flex flex-col gap-4 p-5 outline-hidden">
          <div className="flex items-center justify-between">
            <Heading slot="title" className="text-lg font-semibold text-text">
              {msg.shortcuts.title}
            </Heading>
            <IconButton aria-label={msg.common.close} onPress={() => onOpenChange(false)}>
              <XIcon aria-hidden />
            </IconButton>
          </div>
          {GROUPS.map((group) => (
            <section key={group} aria-labelledby={`shortcut-group-${group}`} className="flex flex-col gap-1">
              <h3 id={`shortcut-group-${group}`} className="text-sm font-medium text-text-muted">
                {msg.shortcuts.groups[group]}
              </h3>
              <ul className="flex flex-col">
                {SHORTCUTS.filter((s) => s.group === group).map((s) => (
                  <li key={s.id} className="flex h-8 items-center justify-between gap-4 text-md text-text">
                    <span>{s.label}</span>
                    <Kbd>{s.keys}</Kbd>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <p className="text-sm text-text-muted">{msg.shortcuts.volumeHint}</p>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
