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

export interface UpdateView {
  /** unsupported: a development run, which never updates itself. */
  status: 'idle' | 'checking' | 'none' | 'downloading' | 'ready' | 'error' | 'unsupported'
  /** This app's version. */
  current: string
  /** The newer version being downloaded or ready to install. */
  version?: string
  percent?: number
  error?: string
}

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
  /** A button in this slot is mapped to Shift. */
  usesShift: boolean
  /**
   * For a slot that uses Shift: whether the Shift layer on the controller is this slot's own.
   * 'own' = the matched profile's Shift layer is loaded; 'other' = a different one is loaded
   * (otherName says whose, if known); 'unsaved' = the matched profile was saved without a Shift layer;
   * 'empty' = the Shift layer is unloaded (no remaps), so holding Shift gives plain gamepad input;
   * undefined = not applicable (slot doesn't use Shift, or doesn't match a profile).
   */
  shiftFit?: 'own' | 'other' | 'unsaved' | 'empty'
  shiftOtherName?: string
}

/** The controller's single Shift layer. */
export interface ShiftView {
  remaps: RemapView[]
  /** Library profiles whose own Shift layer is exactly this one. */
  matches: { id: string; name: string }[]
  /** Slots that have a button mapped to Shift. */
  usedBy: { id: string; label: string }[]
  restorable?: { createdAt: string; replacedWith: string }
}

export interface AutoShiftStatus {
  at: string
  ok: boolean
  message: string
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
  /** The profile carries its own Shift layer. */
  hasShift: boolean
  shiftRemaps: RemapView[]
  /** Its slot maps a button to Shift, but it was saved without a Shift layer (re-save to keep one). */
  shiftMissing: boolean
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
  /** GameSir Connect was found on this PC, so it can be opened from here. */
  connectInstalled: boolean
  /** Self-update status (installed copies only). */
  update: UpdateView
  device: DeviceView
  slots: SlotView[] | null
  shift: ShiftView | null
  /** Swap in the active slot's own Shift layer when the slot changes on the controller. */
  autoShift: boolean
  /**
   * Auto-swap can be switched on. False for now: any command the app sends puts the C2 in "app"
   * mode, which suspends Shift, so watching the active slot breaks Shift (PROTOCOL.md §7).
   */
  autoShiftAvailable: boolean
  /** Last thing the auto-swap did (for a toast and the Shift card). */
  autoShiftStatus?: AutoShiftStatus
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

export interface ShiftPlanView {
  /** Whose Shift layer would be loaded. */
  sourceLabel: string
  before: RemapView[]
  after: RemapView[]
  bytesChanged: number
  noop: boolean
  /** Other slots that use Shift and would get this Shift layer too. */
  otherUsers: { id: string; label: string; name?: string }[]
}

export interface PlanView {
  /** Target: a slot id, or 'shift' for the Shift layer alone. */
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
  /** Loading a profile with its own Shift layer into a slot: what loading that layer too would do. */
  shift?: ShiftPlanView
  /** Target is the Shift layer: slots that use it. */
  shiftUsers?: { id: string; label: string; name?: string }[]
}

export interface WriteOptionsView {
  /** Also load the profile's own Shift layer (only when the profile has one). */
  withShift?: boolean
}

/** 'empty': an empty Shift layer (Shift target only). */
export type WriteSourceRef = { kind: 'profile'; id: string } | { kind: 'restore' } | { kind: 'empty' }

export interface WriteProgress {
  /** 'slot' or 'shift': which block is being written. */
  block: 'slot' | 'shift'
  phase: 'backup' | 'write' | 'verify'
  done: number
  total: number
}

export interface WriteOutcome {
  ok: boolean
  message: string
  backupFiles: string[]
  /** On failure part-way through a write: the block ('1'..'4' or 'shift') that may be partly changed. */
  failedBlock?: string
  /** On such a failure: its previous contents were backed up, so it can be put back. */
  restorable?: boolean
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
  /** target: slot id or 'shift'. */
  planWrite(target: string, source: WriteSourceRef): Promise<Result<PlanView>>
  executeWrite(target: string, source: WriteSourceRef, opts?: WriteOptionsView): Promise<WriteOutcome>

  updateProfile(id: string, meta: ProfileMeta): Promise<Result<ProfileView>>
  duplicateProfile(id: string): Promise<Result<ProfileView>>
  deleteProfile(id: string): Promise<Result<void>>
  importProfiles(): Promise<Result<{ imported: string[]; failed: string[] }>>
  exportProfile(id: string): Promise<Result<string | null>>
  openLibraryFolder(): Promise<void>
  openGameSirConnect(): Promise<Result<void>>
  checkForUpdates(): Promise<void>
  /** The button tester opened or closed: while open, the app sends the controller nothing. */
  setTesting(on: boolean): Promise<void>
  /** Restart into the downloaded update (waits for any controller operation to finish). */
  installUpdate(): Promise<Result<void>>
  chooseLibraryFolder(copyExisting: boolean): Promise<Result<string | null>>
  resetLibraryFolder(): Promise<Result<string>>

  setTheme(theme: ThemeSetting): Promise<void>
  setAutoShift(on: boolean): Promise<void>

  onState(cb: (s: AppState) => void): () => void
  onProgress(cb: (p: WriteProgress) => void): () => void
}

export const IPC = {
  invoke: 'gscca:invoke',
  state: 'gscca:state',
  progress: 'gscca:progress'
} as const

export type ApiMethod = Exclude<keyof GsccaApi, 'onState' | 'onProgress'>
