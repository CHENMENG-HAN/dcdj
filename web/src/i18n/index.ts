import { localeStore, htmlLang, type Locale } from '@/lib/locale.ts'
import { en } from './en.ts'
import type { Messages } from './types.ts'
import { zh } from './zh-TW.ts'

export type { Messages } from './types.ts'

const dictionaries: Record<Locale, Messages> = { en, 'zh-TW': zh }

/** The locale in effect right now (the stored preference, or the browser's languages). */
export const currentLocale = (): Locale => localeStore.locale()

/**
 * Every user-visible string. A view of whichever dictionary is active at the moment of the read, so
 * `msg.queue.title` is right after a language switch with no re-import. Do not keep a value from
 * it at module load: read it inside the function or component that shows it.
 *
 * A language switch does not remount anything: App re-renders from the top and each `msg.*` read is
 * fresh. So never cache a `msg` value in useMemo/useState/useRef or at module scope, and do not wrap a
 * component that renders text in React.memo unless it subscribes to the locale (`useLocale`).
 */
export const msg: Messages = new Proxy({} as Messages, {
  get: (_target, key: string | symbol) => dictionaries[currentLocale()][key as keyof Messages],
  has: (_target, key) => key in dictionaries[currentLocale()],
  ownKeys: () => Reflect.ownKeys(dictionaries[currentLocale()]),
  getOwnPropertyDescriptor: (_target, key) => ({
    configurable: true,
    enumerable: true,
    value: dictionaries[currentLocale()][key as keyof Messages],
  }),
})

/** <html lang> and the page title follow the locale; runs on every change, and once at start. */
function syncDocument(locale: Locale): void {
  document.documentElement.lang = htmlLang(locale)
  document.title = dictionaries[locale].app.title
}
localeStore.onChange = syncDocument

/** Read the stored preference and apply it to the document. Call once before the first render. */
export function initI18n(): void {
  localeStore.reload()
}
