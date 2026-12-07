import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { localeStore } from '@/lib/locale.ts'
import { Requester } from './Requester.tsx'

beforeEach(() => localeStore.set('zh-TW'))

describe('Requester', () => {
  it('shows a person with their name and the first letter when they have no avatar', () => {
    const { container } = render(<Requester member={{ id: 'u1', name: 'Mei' }} />)
    expect(screen.getByText('Mei', { selector: 'span.truncate' })).toBeInTheDocument()
    expect(container.querySelector('[aria-hidden]')).toHaveTextContent('M')
  })

  it("gives Autoplay a sparkle and the name in the viewer's language", () => {
    const { container } = render(<Requester member={{ id: 'autoplay', name: 'x' }} />)
    expect(screen.getByText('自動播放')).toBeInTheDocument()
    expect(container.querySelector('[data-autoplay]')).not.toBeNull()
  })
})
