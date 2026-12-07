const KEY = 'dcdj:fullscreen-tab'

export type PanelTab = 'lyrics' | 'queue' | 'listeners'

// localStorage can be missing or throw (private windows, blocked site data): every access is guarded.
/** The tab the viewer last had open in the full-screen player's side panel. The queue by default. */
export function readPanelTab(): PanelTab {
  try {
    const v = window.localStorage.getItem(KEY)
    return v === 'lyrics' || v === 'listeners' ? v : 'queue'
  } catch {
    return 'queue'
  }
}

export function rememberPanelTab(tab: PanelTab): void {
  try {
    window.localStorage.setItem(KEY, tab)
  } catch {
    // not remembered; the next full-screen open starts on the queue
  }
}
