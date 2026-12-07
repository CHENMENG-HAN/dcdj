import type { ReactNode } from 'react'
import { cn } from '@/lib/utils.ts'

export interface EmptyStateProps {
  /** A Phosphor icon element. */
  icon: ReactNode
  title: string
  description?: string
  /** One action, usually a Button. */
  action?: ReactNode
  className?: string
}

/** Icon, one sentence, one action. */
export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}>
      <div aria-hidden className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-2xl text-text-muted">
        {icon}
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-lg font-medium text-text">{title}</p>
        {description ? <p className="text-md text-text-muted">{description}</p> : null}
      </div>
      {action}
    </div>
  )
}
