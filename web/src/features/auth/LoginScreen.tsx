import { WarningCircleIcon } from '@phosphor-icons/react'
import { Link } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { focusRing } from '@/ui/styles.ts'
import type { LoginNotice } from './loginNotice.ts'

export interface LoginScreenProps {
  /** Where to land after signing in (a guild path), if the visitor came in through one. */
  returnTo?: string
  notice?: LoginNotice
}

/** Signed-out screen: one card, one way in. */
export function LoginScreen({ returnTo, notice }: LoginScreenProps) {
  const href = returnTo ? `/auth/login?returnTo=${encodeURIComponent(returnTo)}` : '/auth/login'
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg p-6 text-text">
      <div className="flex w-full max-w-sm flex-col items-center gap-6 rounded-lg border border-border bg-surface-1 p-8 text-center">
        <div className="flex flex-col gap-2">
          <h1 className="text-xl font-semibold">{msg.app.name}</h1>
          <p className="text-md text-text-muted">{msg.login.description}</p>
        </div>
        {notice ? (
          <p role="alert" className="flex items-start gap-2 text-left text-md text-danger">
            <WarningCircleIcon aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0" />
            <span>{notice === 'denied' ? msg.login.denied : msg.login.failed}</span>
          </p>
        ) : null}
        <Link
          href={href}
          className={cn(
            'inline-flex h-10 w-full items-center justify-center rounded-sm bg-accent px-4 text-md font-medium text-on-accent transition-colors',
            'data-hovered:bg-accent-hover data-pressed:bg-accent-hover data-pressed:brightness-90',
            focusRing,
          )}
        >
          {msg.login.action}
        </Link>
      </div>
    </main>
  )
}
