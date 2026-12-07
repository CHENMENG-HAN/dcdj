import type { ReactNode } from 'react'
import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const seen: Record<string, unknown>[] = []
vi.mock('motion/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('motion/react')>()
  return {
    ...actual,
    motion: new Proxy(actual.motion, {
      get(target, prop, receiver) {
        if (prop === 'div') {
          return (props: Record<string, unknown>) => {
            seen.push(props)
            const { children, className, exit } = props as { children?: ReactNode; className?: string; exit?: unknown }
            return (
              <div className={className} data-motion-exit={exit ? JSON.stringify(exit) : undefined}>
                {children}
              </div>
            )
          }
        }
        return Reflect.get(target, prop, receiver)
      },
    }),
  }
})

import { Fade } from './FullScreenPlayer.tsx'

describe('Fade', () => {
  beforeEach(() => {
    seen.length = 0
  })

  it('delays the enter only: the exit transition has no delay', () => {
    render(<Fade delay={0.08}>x</Fade>)
    const props = seen.at(-1) as { animate: { transition: { delay: number } }; exit: { transition: { delay?: number } }; transition?: unknown }
    expect(props.animate.transition.delay).toBe(0.08)
    expect(props.exit.transition.delay).toBeUndefined()
    expect(props.transition).toBeUndefined()
  })
})
