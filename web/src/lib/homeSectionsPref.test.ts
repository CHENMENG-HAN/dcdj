import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_HOME_SECTIONS,
  dropSectionInOrder,
  HOME_SECTIONS,
  isDefaultHomeSections,
  moveSectionInOrder,
  normalizeHomeSections,
  readHomeSections,
  rememberHomeSections,
  resetHomeSectionsStore,
  subscribeHomeSections,
} from './homeSectionsPref.ts'

beforeEach(() => {
  resetHomeSectionsStore()
})

describe('homeSectionsPref', () => {
  it('starts at the default order with nothing hidden', () => {
    expect(readHomeSections()).toEqual(DEFAULT_HOME_SECTIONS)
    expect(isDefaultHomeSections(readHomeSections())).toBe(true)
  })

  it('normalizes partial, duplicate or unknown section ids', () => {
    const norm = normalizeHomeSections({
      order: ['recent', 'favorites', 'recent', 'unknown', 42],
      hidden: ['charts', 'unknown', 'charts'],
    })
    expect(norm.order).toEqual(['recent', 'favorites', 'radio', 'shared', 'mine', 'charts'])
    expect(norm.hidden).toEqual(['charts'])
    expect(isDefaultHomeSections(norm)).toBe(false)
  })

  it('persists updates to localStorage and notifies subscribers', () => {
    const listener = vi.fn()
    const unsub = subscribeHomeSections(listener)
    const saved = rememberHomeSections({
      order: ['recent', 'favorites', 'shared', 'mine', 'charts'],
      hidden: ['charts'],
    })
    expect(saved).toEqual({
      order: ['recent', 'favorites', 'shared', 'mine', 'charts', 'radio'],
      hidden: ['charts'],
    })
    expect(readHomeSections()).toEqual(saved)
    expect(listener).toHaveBeenCalledOnce()
    unsub()
  })

  it('moves sections relative to the visible rows and supports drag-and-drop placement', () => {
    const visible = ['shared', 'mine', 'recent'] as const
    const movedUp = moveSectionInOrder(HOME_SECTIONS, visible, 'mine', -1)
    expect(movedUp).toEqual(['radio', 'favorites', 'mine', 'shared', 'charts', 'recent'])
    expect(moveSectionInOrder(HOME_SECTIONS, visible, 'shared', -1)).toBeNull()
    expect(moveSectionInOrder(HOME_SECTIONS, visible, 'recent', 1)).toBeNull()

    const droppedAfter = dropSectionInOrder(HOME_SECTIONS, 'favorites', 'mine', 'after')
    expect(droppedAfter).toEqual(['radio', 'shared', 'mine', 'favorites', 'charts', 'recent'])
    expect(dropSectionInOrder(HOME_SECTIONS, 'favorites', 'favorites', 'before')).toBeNull()
  })
})
