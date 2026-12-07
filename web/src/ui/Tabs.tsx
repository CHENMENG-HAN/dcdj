import {
  Tab as AriaTab,
  TabList as AriaTabList,
  TabPanel as AriaTabPanel,
  Tabs as AriaTabs,
  type TabListProps as AriaTabListProps,
  type TabPanelProps as AriaTabPanelProps,
  type TabProps as AriaTabProps,
  type TabsProps as AriaTabsProps,
} from 'react-aria-components'
import { cn } from '@/lib/utils.ts'
import { focusRing } from './styles.ts'

/** Tabs: a row of labels over a panel. Controlled (`selectedKey`) when the tab is part of the URL. Arrow keys move between tabs. */
export function Tabs({ className, ...props }: Omit<AriaTabsProps, 'className'> & { className?: string }) {
  return <AriaTabs {...props} className={cn('flex flex-col gap-6', className)} />
}

export function TabList<T extends object>({ className, ...props }: Omit<AriaTabListProps<T>, 'className'> & { className?: string }) {
  return <AriaTabList {...props} className={cn('flex gap-1 border-b border-border', className)} />
}

export function Tab({ className, ...props }: Omit<AriaTabProps, 'className'> & { className?: string }) {
  return (
    <AriaTab
      {...props}
      className={cn(
        '-mb-px flex h-9 cursor-default items-center rounded-t-sm border-b-2 border-transparent px-3 text-md font-medium whitespace-nowrap text-text-muted transition-colors',
        'data-hovered:text-text data-selected:border-accent data-selected:text-text',
        focusRing,
        className,
      )}
    />
  )
}

export function TabPanel({ className, ...props }: Omit<AriaTabPanelProps, 'className'> & { className?: string }) {
  return <AriaTabPanel {...props} className={cn('rounded-md', focusRing, className)} />
}
