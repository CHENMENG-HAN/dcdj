import type { RefObject } from 'react'
import { SearchPanel, type SearchHostProps } from './SearchPanel.tsx'

export interface SearchPageProps extends SearchHostProps {
  /** Lets the page focus the input (the `/` shortcut). */
  inputRef: RefObject<HTMLInputElement | null>
}

/** The search page: the same panel as the palette, always shown. Esc clears, then leaves the input. */
export function SearchPage({ inputRef, ...host }: SearchPageProps) {
  return (
    <div className="max-w-3xl pb-6">
      <SearchPanel variant="page" autoFocus inputRef={inputRef} onEscape={() => inputRef.current?.blur()} {...host} />
    </div>
  )
}
