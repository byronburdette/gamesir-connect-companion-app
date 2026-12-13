import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { join } from 'node:path'
import { appDataDir } from '../library/paths'
import { AppService } from './service'
import { startUpdater } from './updater'
import { IPC, type ApiMethod, type AppState } from '../shared/api'

app.setPath('userData', appDataDir())
app.setAppUserModelId('com.gscca.companion')

if (!app.requestSingleInstanceLock()) app.quit()

let win: BrowserWindow | null = null

const service = new AppService(
  () => win,
  (s: AppState) => win?.webContents.send(IPC.state, s),
  (p) => win?.webContents.send(IPC.progress, p)
)
const api = service.api()
const METHODS = new Set<string>(Object.keys(api))

ipcMain.handle(IPC.invoke, async (event, method: string, args: unknown[]) => {
  // Only our own window may call in, and only named API methods.
  if (!win || event.sender !== win.webContents) throw new Error('Unauthorized')
  if (!METHODS.has(method) || !Array.isArray(args)) throw new Error(`Unknown method ${method}`)
  const fn = api[method as ApiMethod] as (...a: unknown[]) => Promise<unknown>
  const result = await fn(...args)
  if (method === 'setTheme') applyTheme()
  return result
})

function applyTheme(): void {
  const forced = process.env['GSCCA_THEME'] as 'light' | 'dark' | undefined
  nativeTheme.themeSource = forced ?? service.getState().theme
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1000,
    height: 700,
    minWidth: 900,
    minHeight: 620,
    show: false,
    title: 'GameSir Connect Companion App',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#f6f7f9',
    autoHideMenuBar: true,
    // Packaged, the window takes the exe's icon; in development, use the source icon.
    ...(app.isPackaged ? {} : { icon: join(__dirname, '../../build/icon.png') }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.setMenuBarVisibility(false)
  win.once('ready-to-show', () => win?.show())
  win.on('focus', () => void service.refresh(false))
  win.on('closed', () => (win = null))
  // Never navigate away or open new windows from the renderer.
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  // Dev aid: GSCCA_SCREENSHOT=<png> [GSCCA_SCREENSHOT_DELAY=ms] [GSCCA_THEME=light|dark] captures the window and quits.
  const shot = process.env['GSCCA_SCREENSHOT']
  if (shot) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const img = await win!.webContents.capturePage()
        await import('node:fs').then((fs) => fs.promises.writeFile(shot, img.toPNG()))
        app.quit()
      }, Number(process.env['GSCCA_SCREENSHOT_DELAY'] ?? 6000))
    })
  }

  if (process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(async () => {
  await service.init()
  service.attachUpdater(startUpdater)
  applyTheme()
  createWindow()
  // The window shows a loading state right away; the first scan/read happens in the background.
  void service.refresh(true)
})

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore()
    win.focus()
  }
})
app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => service.dispose())
