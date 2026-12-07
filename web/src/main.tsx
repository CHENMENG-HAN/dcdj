import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { initI18n } from './i18n/index.ts'
import { themeStore } from './lib/theme.ts'

// theme-init.js already did this before first paint; this covers a page where that script did not run.
themeStore.reload()
// Same for the language: sets <html lang> and the title, then App follows the locale store.
initI18n()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
