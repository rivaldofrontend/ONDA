import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, Menu, protocol, session, shell, type MenuItemConstructorOptions } from 'electron'
import { IPC_EVENTS } from '../shared/ipc'
import { registerIpcHandlers } from './ipc/registerIpc'
import { AppCore } from './services/appCore'
import {
  isValidThumbnailFileName,
  mimeForThumbnail,
} from './services/thumbnailCache'

const APP_NAME = 'Onda'
const THUMBNAIL_SCHEME = 'onda-thumb'

app.setName(APP_NAME)
if (process.platform === 'win32') app.setAppUserModelId('com.onda.downloader')
if (process.env.ONDA_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.ONDA_USER_DATA))
}

// Precisa acontecer antes do evento `ready`.
protocol.registerSchemesAsPrivileged([
  {
    scheme: THUMBNAIL_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
])

let core: AppCore | null = null
let mainWindow: BrowserWindow | null = null

function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, payload)
  }
}

function resourceFile(name: string): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, name)
    : path.join(app.getAppPath(), 'resources', name)
}

function registerThumbnailProtocol(appCore: AppCore): void {
  protocol.handle(THUMBNAIL_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const fileName = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
      if (url.hostname !== 'cache' || !isValidThumbnailFileName(fileName)) {
        return new Response('Not found', { status: 404 })
      }
      const filePath = path.join(appCore.thumbnailDir, fileName)
      const data = await fs.promises.readFile(filePath)
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'Content-Type': mimeForThumbnail(fileName),
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

function installMenu(): void {
  const isMac = process.platform === 'darwin'
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: APP_NAME,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'Editar',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'Janela',
      submenu: [{ role: 'minimize' }, { role: 'close' }],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow(): void {
  if (!core) return
  const isMac = process.platform === 'darwin'
  const iconPath = resourceFile('icon.png')

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 720,
    show: false,
    backgroundColor: '#090b0f',
    title: APP_NAME,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    ...(isMac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 20, y: 24 } }
      : {
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: { color: '#0a0c11', symbolColor: '#9aa3b2', height: 46 },
        }),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false,
      devTools: !app.isPackaged || process.env.ONDA_DEVTOOLS === '1',
    },
  })

  const window = mainWindow
  const devServerUrl = process.env.ELECTRON_RENDERER_URL

  window.once('ready-to-show', () => window.show())
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    const current = window.webContents.getURL()
    if (url === current) return
    if (devServerUrl && url.startsWith(devServerUrl)) return
    event.preventDefault()
  })
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())

  if (devServerUrl) {
    void window.loadURL(devServerUrl)
    if (process.env.ONDA_DEVTOOLS === '1') window.webContents.openDevTools({ mode: 'detach' })
  } else {
    void window.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

async function bootstrap(): Promise<void> {
  const userDataDir = app.getPath('userData')
  const bundledBinDir = app.isPackaged
    ? path.join(process.resourcesPath, 'bin')
    : path.join(app.getAppPath(), 'resources', 'bin')
  const defaultDownloadsRoot = process.env.ONDA_DOWNLOAD_ROOT
    ? path.resolve(process.env.ONDA_DOWNLOAD_ROOT)
    : app.getPath('downloads')

  core = new AppCore(
    {
      userDataDir,
      bundledBinDir,
      defaultDownloadsRoot,
      version: app.getVersion(),
      consoleLogs: !app.isPackaged || process.env.ONDA_LOG_CONSOLE === '1',
    },
    {},
  )

  core.setEvents({
    onJobUpdated: (job) => broadcast(IPC_EVENTS.jobUpdated, job),
    onJobRemoved: (jobId) => broadcast(IPC_EVENTS.jobRemoved, jobId),
    onHistoryUpdated: (history) => broadcast(IPC_EVENTS.historyUpdated, history),
    onSettingsUpdated: (settings) => broadcast(IPC_EVENTS.settingsUpdated, settings),
    onDepsProgress: (progress) => broadcast(IPC_EVENTS.depsProgress, progress),
    onDepsUpdated: (status) => broadcast(IPC_EVENTS.depsUpdated, status),
  })

  registerThumbnailProtocol(core)
  await core.init()
  registerIpcHandlers({ core, getWindow: () => mainWindow })
  installMenu()
  createWindow()
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    try {
      await bootstrap()
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('[onda] falha fatal na inicialização:', error)
      dialog.showErrorBox(
        'Onda não pôde iniciar',
        `Ocorreu um erro ao preparar o aplicativo.\n\n${error instanceof Error ? error.message : String(error)}`,
      )
      app.quit()
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0 && core) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    core?.dispose()
  })

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
  })
}
