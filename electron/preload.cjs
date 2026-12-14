const { contextBridge } = require('electron')

// Minimal, safe bridge. The web app does not need privileged APIs today: file
// input uses the standard picker and exports use the native Save dialog. We only
// expose read-only environment info for diagnostics.
contextBridge.exposeInMainWorld('dualviewDesktop', {
  isDesktop: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
})
