import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Popover } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { Cover } from '@/ui/index.ts'

/** How long the pointer must rest on a cover before the large preview floats out. */
export const PREVIEW_DELAY_MS = 600

export interface CoverPreviewProps {
  src?: string
  title: string
  /** The small cover that is hovered. */
  children: ReactNode
}

/**
 * Hover preview (DESIGN.md "Search and command palette"): after 600ms on the cover, a 240px cover and the full title
 * float beside it. It is a non-modal popover that never takes focus, so it is not in the tab order
 * and keyboard use (where focus stays in the input) is unaffected. Mouse and pen only, not touch.
 */
export function CoverPreview({ src, title, children }: CoverPreviewProps) {
  const anchor = useRef<HTMLSpanElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [open, setOpen] = useState(false)

  useEffect(() => () => clearTimeout(timer.current), [])

  const cancel = () => {
    clearTimeout(timer.current)
    setOpen(false)
  }

  return (
    <>
      <span
        ref={anchor}
        className="flex"
        onPointerEnter={(e) => {
          if (e.pointerType === 'touch') return
          clearTimeout(timer.current)
          timer.current = setTimeout(() => setOpen(true), PREVIEW_DELAY_MS)
        }}
        onPointerLeave={cancel}
        onPointerDown={cancel}
      >
        {children}
      </span>
      <Popover
        triggerRef={anchor}
        isOpen={open}
        isNonModal
        placement="right top"
        offset={12}
        className="animate-ui-in pointer-events-none z-(--z-popover) w-60 rounded-lg bg-overlay p-2 text-text shadow-popover"
      >
        {/* The title is already in the row: this is for sighted users only. */}
        <div aria-hidden className="flex flex-col gap-2">
          <Cover src={src} size="large" alt={msg.search.previewLabel} className="aspect-square size-auto w-full rounded-md" />
          <p className="px-1 pb-1 text-sm break-words">{title}</p>
        </div>
      </Popover>
    </>
  )
}
