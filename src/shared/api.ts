// Typed IPC contract between the main process and the renderer (exposed by the preload as window.gscca).
// Plain data only: everything here is structured-cloneable.

export type ThemeSetting = 'system' | 'light' | 'dark'

export interface RemapView {
  from: string
  to: string[]
  disabled?: boolean
  turbo?: boolean
  toggle?: boolean
  macroSteps?: number
}

export type DeviceStatus = 'loading' | 'not_found' | 'asleep' | 'ready' | 'connect_running' | 'unsupported' | 'error'

export interface DeviceView {
  status: DeviceStatus
  model?: string
  modelName?: string
  connection?: 'dongle' | 'wired'
  vidpid?: string
  firmware?: string
  dongleFirmware?: string
  /** Driver proven on hardware; untested drivers are read-only in the UI. */
  tested?: boolean
  slotCount?: number
  error?: string
  unsupported?: { product?: string; vidpid: string }[]
}

export interface SlotView {
  id: string
  label: string
  remaps: RemapView[]
  notes: string[]
  match?: { id: string; name: string; vibrationDiffers: boolean }
  /** Newest backup that "Restore previous" would put back, if any. */
  restorable?: { createdAt: string; replacedWith: string }
}

export interface ProfileView {
  /** File name inside the library folder (the renderer never handles full paths). */
  id: string
  name: string
  game: string
  notes: string
  model: string
  firmware: string
  createdAt: string
  updatedAt: string
  remaps: RemapView[]
  decodedNotes: string[]
  hasShift: boolean
  /** Another profile has the same name (e.g. a cloud sync conflict copy). */
  duplicateName: boolean
}

export interface LibraryView {
  dir: string
  isDefault: boolean
  available: boolean
  error?: string
  profiles: ProfileView[]
  unreadable: string[]
}

export interface AppState {
  connectRunning: 'yes' | 'no' | 'unknown'
  device: DeviceView
  slots: SlotView[] | null
  /** Slots shown are from an earlier read (device not readable right now). */
  slotsStale: boolean
  slotsReadAt?: string
  activeSlot?: number
  library: LibraryView
  /** Display names for internal codes, from the connected (or last known) driver. */
  buttonNames: Record<string, string>
  busy: boolean
  theme: ThemeSetting
}

export interface PlanView {
  slot: string
  sourceLabel: string
  before: RemapView[]
  after: RemapView[]
  beforeNotes: string[]
  afterNotes: string[]
  bytesChanged: number
  ranges: number
  packets: number
  warnings: string[]
  noop: boolean
}

export type WriteSourceRef = { kind: 'profile'; id: string } | { kind: 'restore' }

export interface WriteProgress {
  phase: 'backup' | 'write' | 'verify'
  done: number
  total: number
}

export interface WriteOutcome {
  ok: boolean
  message: string
  backupFile?: string
}

export interface SaveRequest {
  slot: string
  name: string
  game: string
  notes: string
  replace: boolean
}

export interface ProfileMeta {
  name: string
  game: string
  notes: string
}

/** Result wrapper so errors arrive as readable messages, not rejected IPC calls. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string; code?: string }

export interface GsccaApi {
  getState(): Promise<AppState>
  /** full: re-read the slots even if recently read. */
  refresh(full: boolean): Promise<AppState>

  saveSlot(req: SaveRequest): Promise<Result<ProfileView>>
  planWrite(slot: string, source: WriteSourceRef): Promise<Result<PlanView>>
  executeWrite(slot: string, source: WriteSourceRef): Promise<WriteOutcome>

  updateProfile(id: string, meta: ProfileMeta): Promise<Result<ProfileView>>
  duplicateProfile(id: string): Promise<Result<ProfileView>>
  deleteProfile(id: string): Promise<Result<void>>
  importProfiles(): Promise<Result<{ imported: string[]; failed: string[] }>>
  exportProfile(id: string): Promise<Result<string | null>>
  openLibraryFolder(): Promise<void>
  chooseLibraryFolder(copyExisting: boolean): Promise<Result<string | null>>
  resetLibraryFolder(): Promise<Result<string>>

  setTheme(theme: ThemeSetting): Promise<void>

  onState(cb: (s: AppState) => void): () => void
  onProgress(cb: (p: WriteProgress) => void): () => void
}

export const IPC = {
  invoke: 'gscca:invoke',
  state: 'gscca:state',
  progress: 'gscca:progress'
} as const

export type ApiMethod = Exclude<keyof GsccaApi, 'onState' | 'onProgress'>
