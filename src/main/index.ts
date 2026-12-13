// Placeholder main process: the real app (IPC, library, UI) is built in PLAN.md step 4.
import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { appDataDir } from '../library/paths'

app.setPath('userData', appDataDir())

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1000,
    height: 700,
    show: false,
    title: 'GameSir Connect Companion App',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.once('ready-to-show', () => win.show())
  if (process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(createWindow)
app.on('window-all-closed', () => app.quit())
