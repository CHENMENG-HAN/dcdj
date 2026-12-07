import { WarningCircleIcon } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { Button } from './Button.tsx'

export interface ErrorStateProps {
  title?: string
  description?: string
  /** When given, a retry button is shown. */
  onRetry?: () => void
  /** Replaces the default retry button. */
  action?: ReactNode
  className?: string
}

export function ErrorState({
  title = msg.state.errorTitle,
  description = msg.state.errorDescription,
  onRetry,
  action,
  className,
}: ErrorStateProps) {
  return (
    <div role="alert" className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}>
      <div aria-hidden className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-2xl text-danger">
        <WarningCircleIcon />
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-lg font-medium text-text">{title}</p>
        <p className="text-md text-text-muted">{description}</p>
      </div>
      {action ?? (onRetry ? <Button onPress={onRetry}>{msg.common.retry}</Button> : null)}
    </div>
  )
}
