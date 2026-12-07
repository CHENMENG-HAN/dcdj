import { Fragment, type ReactElement, type ReactNode, type RefObject } from 'react'
import {
  Header,
  Menu as AriaMenu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Popover,
  Separator,
  SubmenuTrigger,
  type Placement,
} from 'react-aria-components'
import { CaretRightIcon, CheckIcon } from '@phosphor-icons/react'
import { cn } from '@/lib/utils.ts'
import { focusRingInset } from './styles.ts'
import { Kbd } from './Kbd.tsx'

export interface MenuItemDef {
  id: string
  label: string
  icon?: ReactNode
  shortcut?: string
  tone?: 'default' | 'danger'
  isDisabled?: boolean
  /** Draws a divider above this item. */
  separatorBefore?: boolean
  /** Muted text at the end of the row (a count). */
  hint?: string
  onAction?: () => void
  /**
   * Makes this row open a submenu (one level) instead of acting: `items` are its rows (they cannot have submenus
   * themselves), named `label` for assistive technology. The submenu scrolls past about 20 rows.
   */
  submenu?: { label: string; items: MenuItemDef[] }
}

/** A labelled group of mutually exclusive choices (radio semantics), drawn above the items. */
export interface MenuRadioGroup {
  label: string
  options: { id: string; label: string }[]
  selectedId: string
  onChange: (id: string) => void
}

export interface MenuProps {
  /** The element that opens the menu: a React Aria Button (our Button / IconButton). */
  trigger?: ReactElement
  /**
   * Instead of `trigger`: the menu is positioned against this element and opened by the caller (`isOpen`). For triggers that
   * must not be focusable controls, such as inside a listbox option.
   */
  triggerRef?: RefObject<Element | null>
  isOpen?: boolean
  'aria-label': string
  items: MenuItemDef[]
  /** Marks one item as the current choice (radio semantics, trailing check), e.g. the active server. */
  selectedId?: string
  /** Radio choices shown before `items`, separated from them by a divider (e.g. the appearance setting). */
  radioGroup?: MenuRadioGroup | MenuRadioGroup[]
  placement?: Placement
  /** Called when the menu opens or closes. */
  onOpenChange?: (isOpen: boolean) => void
}

const itemClass = cn(
  'flex h-8 cursor-default items-center gap-2 rounded-sm px-2 text-md select-none',
  'data-focused:bg-surface-2 data-pressed:bg-surface-3 data-disabled:text-text-subtle',
  focusRingInset,
)

/** What a row shows: icon, label, count, shortcut. */
function rowContent(item: MenuItemDef): ReactNode {
  return (
    <>
      {item.icon ? <span className="flex shrink-0 text-lg">{item.icon}</span> : null}
      <span className="flex-1 truncate">{item.label}</span>
      {item.hint ? <span className="shrink-0 text-xs text-text-subtle tabular-nums">{item.hint}</span> : null}
      {item.shortcut ? <Kbd>{item.shortcut}</Kbd> : null}
    </>
  )
}

export function Menu({ trigger, items, selectedId, radioGroup, placement = 'bottom start', onOpenChange, triggerRef, isOpen, ...rest }: MenuProps) {
  const groups = radioGroup ? (Array.isArray(radioGroup) ? radioGroup : [radioGroup]) : []
  return (
    <MenuTrigger isOpen={isOpen} onOpenChange={onOpenChange}>
      {trigger}
      <Popover
        triggerRef={triggerRef}
        aria-label={triggerRef ? rest['aria-label'] : undefined}
        placement={placement}
        offset={4}
        className="animate-ui-in z-(--z-popover) min-w-48 rounded-lg bg-overlay p-1 shadow-popover"
      >
        <AriaMenu
          aria-label={rest['aria-label']}
          className="outline-hidden"
          selectionMode={selectedId === undefined ? 'none' : 'single'}
          selectedKeys={selectedId === undefined ? undefined : [selectedId]}
        >
          {groups.map((group, i) => (
            <Fragment key={group.label}>
              {i > 0 ? <Separator className="-mx-1 my-1 h-px bg-border" /> : null}
              <MenuSection
                selectionMode="single"
                selectedKeys={[group.selectedId]}
                onSelectionChange={(keys) => {
                  const id = [...keys][0]
                  // Pressing the current choice would deselect it: keep it, nothing changed.
                  if (typeof id === 'string') group.onChange(id)
                }}
              >
                <Header className="px-2 pt-1 pb-0.5 text-xs text-text-subtle">{group.label}</Header>
                {group.options.map((o) => (
                  <MenuItem key={o.id} id={o.id} textValue={o.label} className={cn(itemClass, 'text-text')}>
                    {({ isSelected }) => (
                      <>
                        <span className="flex-1 truncate">{o.label}</span>
                        {isSelected ? <CheckIcon aria-hidden className="size-4 shrink-0 text-accent-text" /> : null}
                      </>
                    )}
                  </MenuItem>
                ))}
              </MenuSection>
            </Fragment>
          ))}
          {groups.length > 0 && items.length > 0 ? <Separator className="-mx-1 my-1 h-px bg-border" /> : null}
          {items.map((item) => (
            <Fragment key={item.id}>
              {item.separatorBefore ? <Separator className="-mx-1 my-1 h-px bg-border" /> : null}
              {item.submenu ? (
                <SubmenuTrigger>
                  <MenuItem id={item.id} textValue={item.label} isDisabled={item.isDisabled} className={cn(itemClass, 'text-text')}>
                    {rowContent(item)}
                    <CaretRightIcon aria-hidden className="size-4 shrink-0 text-text-subtle" />
                  </MenuItem>
                  <Popover offset={-4} crossOffset={-4} className="animate-ui-in z-(--z-popover) max-h-160 min-w-48 max-w-72 overflow-y-auto rounded-lg bg-overlay p-1 shadow-popover">
                    <AriaMenu aria-label={item.submenu.label} className="outline-hidden">
                      {item.submenu.items.map((sub) => (
                        <Fragment key={sub.id}>
                          {sub.separatorBefore ? <Separator className="-mx-1 my-1 h-px bg-border" /> : null}
                          <MenuItem id={sub.id} textValue={sub.label} isDisabled={sub.isDisabled} onAction={sub.onAction} className={cn(itemClass, sub.tone === 'danger' ? 'text-danger' : 'text-text')}>
                            {rowContent(sub)}
                          </MenuItem>
                        </Fragment>
                      ))}
                    </AriaMenu>
                  </Popover>
                </SubmenuTrigger>
              ) : (
                <MenuItem
                  id={item.id}
                  textValue={item.label}
                  isDisabled={item.isDisabled}
                  onAction={item.onAction}
                  className={cn(itemClass, item.tone === 'danger' ? 'text-danger' : 'text-text')}
                >
                  {({ isSelected }) => (
                    <>
                      {rowContent(item)}
                      {isSelected ? <CheckIcon aria-hidden className="size-4 shrink-0 text-accent-text" /> : null}
                    </>
                  )}
                </MenuItem>
              )}
            </Fragment>
          ))}
        </AriaMenu>
      </Popover>
    </MenuTrigger>
  )
}
