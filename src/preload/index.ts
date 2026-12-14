// Exposes the typed API (src/shared/api.ts) as window.gscca. Nothing else from Node/Electron leaks out.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type AppState, type GsccaApi, type WriteProgress } from '../shared/api'

const call =
  (method: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(IPC.invoke, method, args)

const api: GsccaApi = {
  getState: call('getState') as GsccaApi['getState'],
  refresh: call('refresh') as GsccaApi['refresh'],
  saveSlot: call('saveSlot') as GsccaApi['saveSlot'],
  planWrite: call('planWrite') as GsccaApi['planWrite'],
  executeWrite: call('executeWrite') as GsccaApi['executeWrite'],
  updateProfile: call('updateProfile') as GsccaApi['updateProfile'],
  duplicateProfile: call('duplicateProfile') as GsccaApi['duplicateProfile'],
  deleteProfile: call('deleteProfile') as GsccaApi['deleteProfile'],
  importProfiles: call('importProfiles') as GsccaApi['importProfiles'],
  exportProfile: call('exportProfile') as GsccaApi['exportProfile'],
  openLibraryFolder: call('openLibraryFolder') as GsccaApi['openLibraryFolder'],
  openGameSirConnect: call('openGameSirConnect') as GsccaApi['openGameSirConnect'],
  checkForUpdates: call('checkForUpdates') as GsccaApi['checkForUpdates'],
  setTesting: call('setTesting') as GsccaApi['setTesting'],
  installUpdate: call('installUpdate') as GsccaApi['installUpdate'],
  chooseLibraryFolder: call('chooseLibraryFolder') as GsccaApi['chooseLibraryFolder'],
  resetLibraryFolder: call('resetLibraryFolder') as GsccaApi['resetLibraryFolder'],
  setTheme: call('setTheme') as GsccaApi['setTheme'],
  setAutoShift: call('setAutoShift') as GsccaApi['setAutoShift'],
  onState(cb) {
    const h = (_: IpcRendererEvent, s: AppState) => cb(s)
    ipcRenderer.on(IPC.state, h)
    return () => ipcRenderer.removeListener(IPC.state, h)
  },
  onProgress(cb) {
    const h = (_: IpcRendererEvent, p: WriteProgress) => cb(p)
    ipcRenderer.on(IPC.progress, h)
    return () => ipcRenderer.removeListener(IPC.progress, h)
  }
}

contextBridge.exposeInMainWorld('gscca', api)
