/** The UI languages we ship. `en` is also the fallback for anything else. */
export type Locale = 'en' | 'zh-TW'

/** The viewer's choice: follow the browser's languages, or force one. */
export type LocalePreference = 'system' | Locale

export const LOCALE_KEY = 'dcdj:locale'
export const LOCALE_PREFERENCES: readonly LocalePreference[] = ['system', 'en', 'zh-TW']

/** Anything that is not a known preference (a stale or hand-edited value) means "system". */
export function parseLocalePreference(value: unknown): LocalePreference {
  return value === 'en' || value === 'zh-TW' ? value : 'system'
}

function browserLanguages(): readonly string[] {
  try {
    const list = navigator.languages
    if (list && list.length > 0) return list
    return navigator.language ? [navigator.language] : []
  } catch {
    return []
  }
}

/** The browser's first language decides: a Chinese one (zh, zh-TW, zh-Hant...) maps to zh-TW, anything else (or nothing) to English. */
export function systemLocale(languages: readonly string[] = browserLanguages()): Locale {
  const first = languages.find((l) => typeof l === 'string' && l.length > 0)
  return first !== undefined && /^zh(?![a-z])/i.test(first) ? 'zh-TW' : 'en'
}

/** An explicit choice wins, otherwise the browser's. */
export function effectiveLocale(preference: LocalePreference, languages?: readonly string[]): Locale {
  return preference === 'system' ? systemLocale(languages) : preference
}

/** The value for <html lang>. */
export function htmlLang(locale: Locale): string {
  return locale === 'zh-TW' ? 'zh-Hant' : 'en'
}

// localStorage can be missing or throw (private windows, blocked site data): every access is guarded.
export function readLocalePreference(): LocalePreference {
  try {
    return parseLocalePreference(window.localStorage.getItem(LOCALE_KEY))
  } catch {
    return 'system'
  }
}

export function writeLocalePreference(preference: LocalePreference): void {
  try {
    if (preference === 'system') window.localStorage.removeItem(LOCALE_KEY)
    else window.localStorage.setItem(LOCALE_KEY, preference)
  } catch {
    // not remembered across visits; it still applies for this one
  }
}

type Listener = () => void

/**
 * The preference as an external store (for useSyncExternalStore), like themeStore: memory plus
 * localStorage, other tabs through the `storage` event. `locale()` is what is shown right now.
 * `onChange` is the hook i18n/index.ts uses to sync <html lang> and the title before listeners run.
 */
export const localeStore = {
  value: undefined as LocalePreference | undefined,
  listeners: new Set<Listener>(),
  onChange: undefined as ((locale: Locale) => void) | undefined,

  get(): LocalePreference {
    return (this.value ??= readLocalePreference())
  },

  /** The locale in effect: the preference, resolved against the browser's languages. */
  locale(): Locale {
    return effectiveLocale(this.get())
  },

  set(preference: LocalePreference): void {
    this.value = preference
    writeLocalePreference(preference)
    this.apply()
  },

  /** Re-read storage (another tab changed it, or first start) and apply. */
  reload(): void {
    this.value = readLocalePreference()
    this.apply()
  },

  apply(): void {
    this.onChange?.(this.locale())
    this.emit()
  },

  emit(): void {
    for (const l of [...this.listeners]) l()
  },

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOCALE_KEY || e.key === null) this.reload()
    }
    window.addEventListener('storage', onStorage)
    return () => {
      this.listeners.delete(listener)
      window.removeEventListener('storage', onStorage)
    }
  },
}
