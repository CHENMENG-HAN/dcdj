import { Fragment } from 'react'

/**
 * A row of short facts (source, rounds, seconds...) split by thin vertical rules instead of dots (DESIGN.md "Music quiz").
 * Screen readers hear a comma between them.
 */
export function Separated({ parts }: { parts: readonly string[] }) {
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? (
            <span className="h-3 w-px shrink-0 bg-border-strong">
              <span className="sr-only">, </span>
            </span>
          ) : null}
          <span className={i === 0 ? 'min-w-0 truncate' : 'shrink-0 whitespace-nowrap'}>{part}</span>
        </Fragment>
      ))}
    </>
  )
}
