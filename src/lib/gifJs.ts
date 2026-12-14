/**
 * Offline GIF.js loader.
 *
 * Historically the app injected gif.js from cdnjs at runtime. To make the app
 * fully offline we bundle `gif.js-upgrade` via npm and expose its constructor on
 * `window.GIF`, so existing CDN-loading code paths are skipped. The worker is
 * resolved from the app's own base URL (served from the bundled `public/`
 * directory), never the network.
 */

// @ts-expect-error - gif.js-upgrade doesn't have types
import GIF from 'gif.js-upgrade'

// Publish the locally bundled constructor so any `if (!window.GIF)` guards in the
// app become no-ops and never reach for the CDN.
if (typeof window !== 'undefined' && !(window as unknown as { GIF?: unknown }).GIF) {
  ;(window as unknown as { GIF: unknown }).GIF = GIF
}

/** Absolute-or-relative URL of the bundled gif.js worker (respects Vite base). */
export function gifWorkerUrl(): string {
  return `${import.meta.env.BASE_URL}gif.worker.js`
}

/** Returns the locally bundled gif.js constructor. */
export function getGifCtor(): unknown {
  return GIF
}
