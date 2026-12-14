// Copies the ffmpeg.wasm core from node_modules into public/ffmpeg-core so the
// app can load it from the local bundle instead of a CDN. Safe to run when the
// package is absent (the FFmpeg path is optional and unused by the default
// export flow, which uses WebCodecs).
import { existsSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = join(root, 'node_modules', '@ffmpeg', 'core', 'dist', 'esm')
const outDir = join(root, 'public', 'ffmpeg-core')

if (!existsSync(srcDir)) {
  console.log('[vendor-ffmpeg] @ffmpeg/core not installed; skipping.')
  process.exit(0)
}

mkdirSync(outDir, { recursive: true })
let copied = 0
for (const name of readdirSync(srcDir)) {
  // Only ship the runtime core files.
  if (name === 'ffmpeg-core.js' || name === 'ffmpeg-core.wasm') {
    copyFileSync(join(srcDir, name), join(outDir, name))
    copied++
  }
}
console.log(`[vendor-ffmpeg] Copied ${copied} file(s) into public/ffmpeg-core.`)
