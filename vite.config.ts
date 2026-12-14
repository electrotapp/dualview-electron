import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  // Relative base so the production build works from a custom app:// scheme
  // (and from file:// as a fallback) without an HTTP server.
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    // Electron bundles a modern Chromium.
    target: 'chrome120',
  },
})
