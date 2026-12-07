import { CheckCircleIcon, InfoIcon, WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import {
  Button as AriaButton,
  Text,
  UNSTABLE_Toast as AriaToast,
  UNSTABLE_ToastContent as AriaToastContent,
  UNSTABLE_ToastQueue as ToastQueue,
  UNSTABLE_ToastRegion as AriaToastRegion,
} from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { focusRing } from './styles.ts'

export type ToastTone = 'default' | 'success' | 'error'
export interface ToastContent {
  message: string
  tone?: ToastTone
  /** One follow-up button, e.g. Undo. It closes the toast when pressed. Timers pause while the toast is hovered or focused. */
  action?: { label: string; onAction: () => void }
}

/** At most 3 toasts are visible; the rest wait in the queue. */
export const toastQueue = new ToastQueue<ToastContent>({ maxVisibleToasts: 3 })

/** Errors stay a little longer so the message can be read. */
export function showToast(content: ToastContent, timeout = content.tone === 'error' ? 8000 : 5000): string {
  return toastQueue.add(content, { timeout })
}

const icons = {
  default: InfoIcon,
  success: CheckCircleIcon,
  error: WarningCircleIcon,
} as const
const iconColor = { default: 'text-text-muted', success: 'text-success', error: 'text-danger' } as const

/** Mount once near the app root. Sits bottom-right, above the 72px player bar. */
export function ToastRegion() {
  return (
    <AriaToastRegion
      queue={toastQueue}
      aria-label={msg.common.notifications}
      className={cn('fixed right-4 bottom-22 z-(--z-toast) flex w-80 flex-col-reverse gap-2 rounded-lg', focusRing)}
    >
      {({ toast }) => {
        const tone = toast.content.tone ?? 'default'
        const Icon = icons[tone]
        return (
          <AriaToast
            toast={toast}
            className={cn('animate-ui-in flex items-start gap-3 rounded-lg bg-overlay p-3 text-text shadow-popover', focusRing)}
          >
            <Icon aria-hidden className={cn('mt-0.5 size-5 shrink-0', iconColor[tone])} />
            <AriaToastContent className="min-w-0 flex-1">
              <Text slot="title" className="block text-md break-words">
                {toast.content.message}
              </Text>
            </AriaToastContent>
            {toast.content.action ? (
              <AriaButton
                onPress={() => {
                  toast.content.action?.onAction()
                  toastQueue.close(toast.key)
                }}
                className={cn(
                  'flex h-6 shrink-0 items-center rounded-sm px-2 text-sm font-medium text-accent-text transition-colors data-hovered:bg-surface-2 data-pressed:bg-surface-3',
                  focusRing,
                )}
              >
                {toast.content.action.label}
              </AriaButton>
            ) : null}
            <AriaButton
              slot="close"
              aria-label={msg.common.dismiss}
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-sm text-text-muted transition-colors data-hovered:bg-surface-2 data-hovered:text-text data-pressed:bg-surface-3',
                focusRing,
              )}
            >
              <XIcon aria-hidden className="size-4" />
            </AriaButton>
          </AriaToast>
        )
      }}
    </AriaToastRegion>
  )
}

/** Sonner-shaped helpers, used by hooks that report outcomes without touching UI code. */
export const toast = {
  message: (message: string) => showToast({ message }),
  success: (message: string) => showToast({ message, tone: 'success' }),
  error: (message: string) => showToast({ message, tone: 'error' }),
}
