import { useRef, type ReactNode, type RefObject } from 'react'
import { SidebarSimpleIcon } from '@phosphor-icons/react'
import { AnimatePresence, motion, useReducedMotion, useReducedMotionConfig } from 'motion/react'
import { CoverFx } from '@/features/player/CoverFx.tsx'
import { useCoverPalette } from '@/hooks/useCoverPalette.ts'
import { useFx } from '@/hooks/useFx.ts'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { FullScreenOverlay, IconButton } from '@/ui/index.ts'
import { BRAND_PALETTE, SPOTLIGHT_PALETTE } from './theater.ts'

const DRAWER = { duration: 0.24, ease: [0.2, 0, 0, 1] } as const
const INSTANT = { duration: 0 } as const
// Entering and leaving the theater: a fade with a slight settle of scale, over the page behind it.
const ENTER = { duration: 0.2, ease: [0.2, 0, 0, 1] } as const
const LEAVE = { duration: 0.14, ease: [0.4, 0, 1, 1] } as const

export interface QuizTheaterProps {
  /** Ambient brand glow (setup, lobby, guessing), the revealed cover's colors, or the results' spotlight. */
  backdrop: 'ambient' | 'reveal' | 'spotlight'
  /** The revealed track's cover (for `reveal`). */
  revealCover?: string
  /** Esc and the header's back button: leave the theater (back to the server's home). */
  onLeave: () => void
  left: ReactNode
  center?: ReactNode
  right?: ReactNode
  /** Pinned to the stage's bottom-right corner (the sound controls). */
  corner?: ReactNode
  /** The full scoreboard drawer's content; none on setup, lobby and results. */
  drawer?: ReactNode
  drawerTitle?: ReactNode
  /** Under the drawer's list (the host's end-game button). */
  drawerFooter?: ReactNode
  drawerOpen?: boolean
  onDrawerOpenChange?: (open: boolean) => void
  /** Results scroll from the top; the other screens are centered in the viewport. */
  scroll?: boolean
  /** The scrollable stage (results scroll their report into view through it). */
  stageRef?: RefObject<HTMLDivElement | null>
  children: ReactNode
}

/**
 * The quiz's full-window dark theater (DESIGN.md "Music quiz"): no sidebar and no player bar, the M17 `CoverFx` backdrop
 * tinted per phase, a floating transparent header (back, live player strip, sound) and a frosted scoreboard drawer
 * that slides over the stage from the right.
 */
export function QuizTheater({
  backdrop,
  revealCover,
  onLeave,
  left,
  center,
  right,
  corner,
  drawer,
  drawerTitle,
  drawerFooter,
  drawerOpen = false,
  onDrawerOpenChange,
  scroll = false,
  stageRef,
  children,
}: QuizTheaterProps) {
  const fx = useFx()
  const cover = useCoverPalette(backdrop === 'reveal' ? revealCover : undefined)
  const palette = backdrop === 'spotlight' ? SPOTLIGHT_PALETTE : backdrop === 'reveal' && cover.colors ? cover : BRAND_PALETTE
  const ownStage = useRef<HTMLDivElement>(null)
  const stage = stageRef ?? ownStage
  const reducedSystem = useReducedMotion() === true
  const reducedConfig = useReducedMotionConfig() === true
  const reduced = reducedSystem || reducedConfig

  return (
    <FullScreenOverlay
      data-testid="quiz-theater"
      aria-label={msg.quiz.title}
      data-scheme="dark"
      // Esc closes the drawer first, then leaves.
      onClose={() => (drawerOpen && onDrawerOpenChange ? onDrawerOpenChange(false) : onLeave())}
    >
      <motion.div
        className="relative flex size-full"
        initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.02 }}
        animate={{ opacity: 1, scale: 1, transition: ENTER }}
        exit={reduced ? { opacity: 0, transition: LEAVE } : { opacity: 0, scale: 1.02, transition: LEAVE }}
      >
        <div className="absolute inset-0 bg-bg">
          <CoverFx fx={fx} palette={palette} scheme="dark" reduced={reduced} measureRef={stage} />
        </div>

        <div className="relative flex min-w-0 flex-1 flex-col">
          <header className="grid h-16 shrink-0 grid-cols-bar-center items-center gap-3 px-6 max-sm:px-3">
            <div className="flex min-w-0 items-center gap-3 justify-self-start">{left}</div>
            <div className="flex min-w-0 justify-self-center">{center}</div>
            <div className="flex items-center gap-1.5 justify-self-end">{right}</div>
          </header>

          <div
            ref={stage}
            className={cn('flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 max-sm:px-4', scroll ? 'scrollbar-none pt-6 pb-16' : 'justify-center py-6')}
          >
            {children}
          </div>
          {corner ? <div className="absolute right-6 bottom-5 max-sm:right-3 max-sm:bottom-3">{corner}</div> : null}
        </div>

        <AnimatePresence initial={false}>
          {drawer && drawerOpen ? (
            <motion.aside
              key="quiz-drawer"
              aria-label={msg.quiz.scoreboard}
              initial={reduced ? { opacity: 0 } : { x: '100%' }}
              animate={reduced ? { opacity: 1 } : { x: 0 }}
              exit={reduced ? { opacity: 0 } : { x: '100%' }}
              transition={reduced ? INSTANT : DRAWER}
              className="absolute inset-y-0 right-0 flex w-90 max-w-full flex-col border-l border-border bg-surface-1/80 backdrop-blur-md"
            >
              <div className="flex h-16 shrink-0 items-center justify-between gap-2 pr-3 pl-5">
                <h2 className="flex items-center gap-2 text-md font-semibold text-text">{drawerTitle}</h2>
                <IconButton aria-label={msg.quiz.scoreboardHide} size="md" onPress={() => onDrawerOpenChange?.(false)}>
                  <SidebarSimpleIcon aria-hidden className="-scale-x-100" />
                </IconButton>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">{drawer}</div>
              {drawerFooter ? <div className="flex shrink-0 justify-end border-t border-border px-5 py-3">{drawerFooter}</div> : null}
            </motion.aside>
          ) : null}
        </AnimatePresence>
      </motion.div>
    </FullScreenOverlay>
  )
}
