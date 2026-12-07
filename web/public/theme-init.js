/*
 * Applies the stored light/dark choice and the UI language (<html lang>) before the first paint, so a viewer who forced a mode never
 * sees the other one flash. A classic blocking script in <head>, loaded with src (the production
 * Content-Security-Policy allows `script-src 'self'` but no inline scripts).
 *
 * Mirrors src/lib/theme.ts: key and values must match (theme-init.test.ts checks it). No stored
 * choice or an unreadable store means "system": no attribute, the CSS follows the OS.
 */
(function () {
  try {
    var v = window.localStorage.getItem('dcdj:theme')
    if (v === 'light' || v === 'dark') document.documentElement.setAttribute('data-theme', v)
  } catch {
    // storage blocked: follow the system
  }
  // The language: <html lang> for the first paint (src/lib/locale.ts decides the same way; themeInit.test.ts checks it).
  try {
    var l = null
    try {
      l = window.localStorage.getItem('dcdj:locale')
    } catch {
      // storage blocked: follow the browser
    }
    if (l !== 'en' && l !== 'zh-TW') {
      var first = (navigator.languages && navigator.languages[0]) || navigator.language || ''
      l = /^zh(?![a-z])/i.test(first) ? 'zh-TW' : 'en'
    }
    document.documentElement.setAttribute('lang', l === 'zh-TW' ? 'zh-Hant' : 'en')
  } catch {
    // leave the lang from index.html
  }
})()
