import { useLayoutEffect, useRef } from 'react'
import { Slider as AriaSlider, SliderThumb, SliderTrack } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'

export interface SliderProps {
  /** Required: there is no visible label. */
  'aria-label': string
  /** Spoken value, e.g. "0 分 42 秒,共 3 分 51 秒". Defaults to the number React Aria derives. */
  'aria-valuetext'?: string
  value?: number
  defaultValue?: number
  minValue?: number
  maxValue?: number
  step?: number
  isDisabled?: boolean
  /** `vertical` fills its parent's height (give the parent one) and grows upward. */
  orientation?: 'horizontal' | 'vertical'
  onChange?: (value: number) => void
  onChangeEnd?: (value: number) => void
  className?: string
}

/** Progress and volume bar: 4px track, 6px and a thumb while hovered, focused or dragged. */
export function Slider({ 'aria-valuetext': valueText, orientation = 'horizontal', className, ...props }: SliderProps) {
  const vertical = orientation === 'vertical'
  const inputRef = useRef<HTMLInputElement>(null)

  // React Aria derives aria-valuetext from the number and has no prop to override it, so set it on
  // the thumb's hidden input after every render (it re-applies its own value on change).
  useLayoutEffect(() => {
    const input = inputRef.current
    if (input && valueText !== undefined) input.setAttribute('aria-valuetext', valueText)
  })

  return (
    <AriaSlider
      {...props}
      orientation={orientation}
      className={cn(
        'group flex cursor-default touch-none data-disabled:opacity-40',
        vertical ? 'h-full justify-center' : 'w-full items-center',
        className,
      )}
    >
      <SliderTrack className={cn('relative flex', vertical ? 'h-full w-4 justify-center' : 'h-4 w-full items-center')}>
        {({ state }) => {
          const percent = `${state.getThumbPercent(0) * 100}%`
          return (
            <>
              <div
                className={cn(
                  'absolute overflow-hidden rounded-full bg-surface-3',
                  vertical
                    ? 'inset-y-0 w-1 transition-[width] group-data-dragging:w-1.5 group-data-hovered:w-1.5'
                    : 'inset-x-0 h-1 transition-[height] group-data-dragging:h-1.5 group-data-hovered:h-1.5',
                )}
              >
                {vertical ? (
                  <div className="absolute inset-x-0 bottom-0 rounded-full bg-accent" style={{ height: percent }} />
                ) : (
                  <div className="h-full rounded-full bg-accent" style={{ width: percent }} />
                )}
              </div>
              <SliderThumb
                inputRef={inputRef}
                className={cn(
                  'size-3 scale-0 rounded-full bg-text transition-transform outline-hidden data-dragging:scale-100 data-focus-visible:scale-100 data-focus-visible:outline-solid data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-focus-visible:outline-accent-text group-data-hovered:scale-100',
                  vertical ? 'left-1/2 -translate-x-1/2' : 'top-1/2 -translate-y-1/2',
                )}
              />
            </>
          )
        }}
      </SliderTrack>
    </AriaSlider>
  )
}
