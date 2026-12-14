const { app, BrowserWindow, protocol, shell, session } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { Readable } = require('node:stream')

const isDev = !!process.env.VITE_DEV_SERVER_URL
const DIST_DIR = path.join(__dirname, '..', 'dist')

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

function mimeFor(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
}

// A privileged custom scheme gives the app a real, secure origin so that ES
// module workers (pdf.js, gif.js), fetch() of local WASM, IndexedDB and WebCodecs
// all behave as they would over https — with zero network access.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
])

function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url)
    // app://bundle/<path>
    let pathname = decodeURIComponent(url.pathname)
    if (!pathname || pathname === '/') pathname = '/index.html'

    const resolved = path.normalize(path.join(DIST_DIR, pathname))
    // Prevent path traversal outside dist/.
    if (!resolved.startsWith(DIST_DIR)) {
      return new Response('Forbidden', { status: 403 })
    }

    let filePath = resolved
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      // SPA fallback.
      filePath = path.join(DIST_DIR, 'index.html')
    }

    // Stream from disk via fs so this also works inside the app.asar archive
    // (Electron patches fs for asar; net.fetch/file:// does not).
    const stat = fs.statSync(filePath)
    const body = Readable.toWeb(fs.createReadStream(filePath))
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': mimeFor(filePath),
        'content-length': String(stat.size),
        'cache-control': 'no-cache',
      },
    })
  })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#121212',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  })

  win.once('ready-to-show', () => win.show())

  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('[dualview] did-fail-load', code, desc, url)
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[dualview] render-process-gone', JSON.stringify(details))
  })

  // Open external links in the OS browser; never in-app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev
      ? url.startsWith(process.env.VITE_DEV_SERVER_URL)
      : url.startsWith('app://')
    if (!allowed) {
      event.preventDefault()
    }
  })

  if (isDev) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    win.loadURL('app://bundle/index.html')
  }

  return win
}

app.whenReady().then(() => {
  if (!isDev) registerAppProtocol()

  // Always show a native Save dialog for downloads (exports), saving wherever
  // the user chooses. No admin rights required.
  session.defaultSession.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({
      title: 'Save DualView export',
      defaultPath: item.getFilename(),
    })
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
