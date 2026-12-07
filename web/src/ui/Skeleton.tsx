import { cn } from '@/lib/utils.ts'

/** Loading placeholder. Size it with className (size-12, h-4 w-32, ...). The pulse stops under reduced motion. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden data-skeleton className={cn('animate-pulse rounded-md bg-surface-2', className)} />
}
