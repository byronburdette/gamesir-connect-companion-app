// Self-update from GitHub releases (electron-updater). Installed copies only: a dev run never updates.
// Flow: check on launch (and every few hours while open) → download in the background → the UI offers
// "Restart to update"; if ignored, the update installs when the app quits.

import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateView } from '../shared/api'

const RECHECK_MS = 6 * 60 * 60 * 1000

export interface Updater {
  check(): Promise<void>
  /** Quit and run the downloaded installer silently, then relaunch. */
  install(): void
}

export function startUpdater(onChange: (u: UpdateView) => void): Updater | undefined {
  const current = app.getVersion()
  if (!app.isPackaged) {
    onChange({ status: 'unsupported', current })
    return undefined
  }

  // Test hook: GSCCA_UPDATE_URL=<http folder with latest.yml> checks there instead of GitHub.
  const testUrl = process.env['GSCCA_UPDATE_URL']
  if (testUrl) autoUpdater.setFeedURL({ provider: 'generic', url: testUrl })

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = null

  let view: UpdateView = { status: 'idle', current }
  const set = (u: Partial<UpdateView>) => {
    view = { ...view, ...u, current }
    onChange(view)
  }

  autoUpdater.on('checking-for-update', () => view.status !== 'ready' && set({ status: 'checking', error: undefined }))
  autoUpdater.on('update-not-available', () => set({ status: 'none' }))
  autoUpdater.on('update-available', (i) => set({ status: 'downloading', version: i.version, percent: 0 }))
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (i) => set({ status: 'ready', version: i.version }))
  autoUpdater.on('error', (e) => view.status !== 'ready' && set({ status: 'error', error: e?.message ?? String(e) }))

  const check = async () => {
    if (view.status === 'ready' || view.status === 'downloading') return
    await autoUpdater.checkForUpdates().catch(() => undefined) // reported through the 'error' event
  }
  void check()
  setInterval(() => void check(), RECHECK_MS)

  return {
    check,
    install: () => autoUpdater.quitAndInstall(true, true)
  }
}
