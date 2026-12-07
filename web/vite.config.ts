import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vite'

// The bot's web server (or `npm run dev:fake` in bot/) listens here during development.
const backend = process.env.VITE_BACKEND ?? 'http://127.0.0.1:3235'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // Never inline assets as data: URIs. The page's Content-Security-Policy only allows fonts and
    // images from its own origin, and Vite would otherwise embed small fonts into the CSS.
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        // Vendor chunks change rarely, so they stay cached across app deploys.
        codeSplitting: {
          groups: [
            // Module ids use "/" on every platform once Vite has normalised them.
            { name: 'vendor-react', test: /node_modules\/(react|react-dom|scheduler)\//, priority: 30 },
            { name: 'vendor-aria', test: /node_modules\/(react-aria-components|@react-aria|@react-stately|@react-types|@internationalized)\//, priority: 20 },
            { name: 'vendor-motion', test: /node_modules\/(motion|motion-dom|motion-utils|framer-motion)\//, priority: 10 },
          ],
        },
      },
    },
  },
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // Same-origin in dev too, so cookies and the Origin check behave exactly like production.
    // `/dev` only exists on the fake backend (`npm run dev:fake`), where it switches the simulated
    // voice state; the real bot has no such route.
    proxy: {
      '/api': backend,
      '/auth': backend,
      // /dev/gallery is a page of this app (see src/dev), not a backend route: let Vite serve it.
      '/dev': { target: backend, bypass: (req) => (req.url?.startsWith('/dev/gallery') ? '/index.html' : undefined) },
    },
  },
})
