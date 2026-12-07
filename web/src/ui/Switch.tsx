import { Switch as AriaSwitch, type SwitchProps as AriaSwitchProps } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'

export interface SwitchProps extends Omit<AriaSwitchProps, 'className' | 'children'> {
  /** Name it with `aria-label` or `aria-labelledby` (a settings row labels it); there is no text inside. */
  className?: string
}

/** On/off toggle: 36x20 track, accent when on. Space toggles; role=switch. */
export function Switch({ className, ...props }: SwitchProps) {
  return (
    <AriaSwitch {...props} className={cn('group inline-flex shrink-0 items-center data-disabled:opacity-40', className)}>
      <span
        aria-hidden
        className={cn(
          'flex h-5 w-9 items-center rounded-full bg-surface-3 px-0.5 transition-colors duration-(--dur-fast)',
          'group-data-selected:bg-accent group-data-hovered:brightness-110',
          'group-data-focus-visible:outline-solid group-data-focus-visible:outline-2 group-data-focus-visible:outline-offset-2 group-data-focus-visible:outline-accent-text',
        )}
      >
        <span className="size-4 rounded-full bg-text transition-transform duration-(--dur-fast) group-data-selected:translate-x-4 group-data-selected:bg-on-accent" />
      </span>
    </AriaSwitch>
  )
}
