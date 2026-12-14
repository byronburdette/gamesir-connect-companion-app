// Main-process service: owns app state, serialises every device operation, and exposes the IPC API.
// All controller and file logic comes from src/protocol, src/core and src/library (step 2-3 code);
// nothing protocol-specific lives here.

import { BrowserWindow, dialog, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { DRIVERS, getDriver, scan, withController, type FoundController, type ScanResult } from '../protocol/session'
import type { DecodedBlock, Driver, Remap } from '../protocol/types'
import { ProtocolError } from '../protocol/types'
import { findGameSirConnect } from '../protocol/connect-process'
import type { Updater } from './updater'
import { differsOnlyInMask, fromHex, slotHash, toHex, validateProfile, PROFILE_FORMAT, PROFILE_FORMAT_VERSION, type ProfileFile } from '../library/profile'
import { listProfiles, sanitizeFileName, saveProfile, writeJson, type LibraryEntry } from '../library/library'
import { checkLibraryDir, loadSettings, resolveLibraryDir, saveSettings } from '../library/settings'
import {
  planWrite,
  restorableBackup,
  sourceFromBackup,
  sourceFromProfile,
  sourceFromProfileShift,
  sourceEmptyShift,
  writeSlot,
  WriteFailure,
  type WriteSource
} from '../core/operations'
import type {
  AppState,
  DeviceView,
  GsccaApi,
  PlanView,
  ProfileMeta,
  ProfileView,
  RemapView,
  Result,
  SaveRequest,
  ShiftView,
  SlotView,
  ThemeSetting,
  WriteOptionsView,
  WriteOutcome,
  WriteProgress,
  WriteSourceRef,
  UpdateView
} from '../shared/api'

const SLOT_REREAD_MS = 60_000
/**
 * Live status: how often USB devices are enumerated (and GameSir Connect's process checked) to notice
 * the dongle being unplugged, the controller sleeping/waking, or Connect starting. Enumeration only:
 * the controller is never opened by this (any command suspends Shift; PROTOCOL.md §7).
 */
const WATCH_MS = 3_000
/** Auto Shift swap: how often the active slot is checked while the feature is on. */
export const AUTO_SHIFT_MS = 2_000
/**
 * Locked off (2026-12-13): every command the app sends (heartbeat, active-slot query) puts the C2 in
 * "app" mode, which suspends Shift, and with no commands the controller reports nothing, so the slot
 * can't be watched without breaking Shift. Dev override only, for experiments.
 */
const AUTO_SHIFT_AVAILABLE = !!process.env['GSCCA_EXPERIMENTAL_AUTO_SHIFT']

const hex4 = (n: number) => n.toString(16).padStart(4, '0').toUpperCase()

/** Dev only: GSCCA_DEBUG_AUTO=1 logs each auto-swap check and its packets to stdout. */
const DEBUG_AUTO = !!process.env['GSCCA_DEBUG_AUTO']
const dbg = (msg: string) => DEBUG_AUTO && console.log(`${new Date().toISOString().slice(11, 23)} ${msg}`)
const dbgPackets = DEBUG_AUTO
  ? (dir: string, bytes: ArrayLike<number>) => {
      const a = Array.from(bytes)
      let end = a.length
      while (end > 8 && a[end - 1] === 0) end--
      dbg(`  ${dir === 'out' ? '>>' : dir === 'in' ? '<<' : '..'} ${a.slice(0, end).map((x) => x.toString(16).padStart(2, '0')).join(' ')}`)
    }
  : undefined

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const fail = (e: unknown): { ok: false; error: string; code?: string } => ({
  ok: false,
  error: (e as Error)?.message ?? String(e),
  code: e instanceof ProtocolError ? e.code : undefined
})

function remapViews(rs: Remap[]): RemapView[] {
  return rs.map((r) => ({ ...r }))
}

const blockLabel = (target: string) => (target === 'shift' ? 'The Shift layer' : `Slot ${target}`)

export class AppService {
  private found?: FoundController
  private driver: Driver = DRIVERS[0]
  private slotBytes = new Map<string, Uint8Array>()
  private shiftBytes?: Uint8Array
  private slotsReadAt = 0
  private queue: Promise<unknown> = Promise.resolve()
  private libraryEntries: LibraryEntry[] = []
  private autoTimer?: ReturnType<typeof setInterval>
  private autoTicking = false
  private autoLastActive?: number
  private watchTimer?: ReturnType<typeof setInterval>
  private lastScanKey = ''
  private connectPath: string | undefined
  private updater: Updater | undefined
  /** The button tester is open: send the controller nothing (any command suspends Shift, PROTOCOL.md §7). */
  private testing = false
  private state: AppState = {
    connectRunning: 'no',
    connectInstalled: false,
    update: { status: 'idle', current: '' },
    device: { status: 'loading' },
    slots: null,
    shift: null,
    autoShift: false,
    autoShiftAvailable: AUTO_SHIFT_AVAILABLE,
    slotsStale: false,
    library: { dir: '', isDefault: true, available: false, profiles: [], unreadable: [] },
    buttonNames: DRIVERS[0].buttonNames,
    busy: false,
    theme: 'system'
  }

  constructor(
    private getWindow: () => BrowserWindow | null,
    private emitState: (s: AppState) => void,
    private emitProgress: (p: WriteProgress) => void
  ) {}

  async init(): Promise<void> {
    const s = await loadSettings().catch(() => ({ theme: undefined, autoShiftSwap: undefined }))
    this.state.theme = s.theme ?? 'system'
    this.state.autoShift = AUTO_SHIFT_AVAILABLE && s.autoShiftSwap === true
    if (this.state.autoShift) this.startAuto()
    this.watchTimer = setInterval(() => void this.watchTick(), WATCH_MS)
    void findGameSirConnect().then((p) => {
      this.connectPath = p
      this.state.connectInstalled = !!p
      this.publish()
    })
  }

  /** What enumeration sees, as a string: a change means the device status changed. */
  private scanKey(s: ScanResult): string {
    const c = s.controllers.map((x) => `${x.detection.device.productId}:${x.detection.state}`).sort().join(',')
    const u = s.unsupported.map((x) => x.productId).sort().join(',')
    return `${s.connectRunning}|${c}|${u}`
  }

  /**
   * Live status (enumeration only). On a change, update the status; read the slots only if the
   * window is focused (the user is looking), otherwise mark them stale so focus re-reads them.
   */
  private async watchTick(): Promise<void> {
    await this.exclusive(async () => {
      let s: ScanResult
      try {
        s = await scan()
      } catch {
        return
      }
      if (this.scanKey(s) === this.lastScanKey) return
      const focused = !!this.getWindow()?.isFocused()
      await this.refreshDevice(false, { scanned: s, allowRead: focused })
      this.recomputeSlots()
      this.publish()
    }, true).catch(() => undefined)
  }

  /** Stop background timers (app quitting). */
  dispose(): void {
    if (this.watchTimer) clearInterval(this.watchTimer)
    this.stopAuto()
  }

  getState(): AppState {
    return this.state
  }

  private publish(): AppState {
    this.emitState(this.state)
    return this.state
  }

  /**
   * Run device/file operations one at a time; the UI shows `busy` meanwhile. `quiet` operations
   * (the auto-swap's periodic check) don't flag busy, so the UI doesn't flicker every 2 seconds.
   */
  private exclusive<T>(fn: () => Promise<T>, quiet = false): Promise<T> {
    const run = this.queue.then(async () => {
      if (!quiet) {
        this.state.busy = true
        this.publish()
      }
      try {
        return await fn()
      } finally {
        if (!quiet || this.state.busy) {
          this.state.busy = false
          this.publish()
        }
      }
    })
    this.queue = run.catch(() => undefined)
    return run
  }

  // ---------- refresh ----------

  refresh(full: boolean): Promise<AppState> {
    return this.exclusive(async () => {
      await this.refreshDevice(full)
      await this.refreshLibrary()
      this.recomputeSlots()
      return this.state
    })
  }

  private async refreshDevice(full: boolean, opts: { scanned?: ScanResult; allowRead?: boolean } = {}): Promise<void> {
    let s: ScanResult
    try {
      s = opts.scanned ?? (await scan())
    } catch (e) {
      this.state.device = { status: 'error', error: (e as Error).message }
      return
    }
    this.lastScanKey = this.scanKey(s)
    this.state.connectRunning = s.connectRunning
    const ready = s.controllers.find((c) => c.detection.state === 'ready')
    const any = ready ?? s.controllers[0]
    const unsupported = s.unsupported.map((u) => ({ product: u.product, vidpid: `${hex4(u.vendorId)}:${hex4(u.productId)}` }))

    if (!any) {
      this.found = undefined
      this.state.device = { status: unsupported.length ? 'unsupported' : 'not_found', unsupported }
      this.markStale()
      return
    }
    const { driver, detection } = any
    if (driver !== this.driver) {
      this.slotBytes.clear()
      this.shiftBytes = undefined
      this.state.activeSlot = undefined
    }
    this.driver = driver
    this.state.buttonNames = driver.buttonNames
    const d = detection.device
    const base: DeviceView = {
      status: 'ready',
      model: driver.id,
      modelName: driver.name,
      connection: detection.connection,
      vidpid: `${hex4(d.vendorId)}:${hex4(d.productId)}`,
      tested: driver.tested,
      slotCount: driver.slotCount,
      firmware: this.state.device.model === driver.id ? this.state.device.firmware : undefined,
      dongleFirmware: this.state.device.model === driver.id ? this.state.device.dongleFirmware : detection.enumeratedFirmware,
      unsupported
    }

    if (!ready) {
      this.found = undefined
      this.state.device = { ...base, status: 'asleep', dongleFirmware: detection.enumeratedFirmware ?? base.dongleFirmware }
      this.markStale()
      return
    }
    this.found = ready
    if (s.connectRunning !== 'no') {
      this.state.device = { ...base, status: 'connect_running' }
      this.markStale()
      return
    }
    const due = full || !this.slotBytes.size || this.state.slotsStale || Date.now() - this.slotsReadAt > SLOT_REREAD_MS
    if (!due) {
      this.state.device = base
      return
    }
    if (opts.allowRead === false || this.testing) {
      // Noticed in the background, or the button tester is open: don't talk to the controller now; read when the window is focused.
      this.state.device = base
      this.markStale()
      return
    }
    try {
      const hasShift = driver.listBlocks().some((b) => b.kind === 'shift')
      const r = await withController(ready, async (t) => {
        const info = await driver.getInfo(t)
        const active = await driver.getActiveSlot(t)
        const bytes = new Map<string, Uint8Array>()
        for (const b of driver.listBlocks().filter((b) => b.kind === 'slot')) bytes.set(b.id, await driver.readBlock(t, b.id))
        const shift = hasShift ? await driver.readBlock(t, 'shift') : undefined
        return { info, active, bytes, shift }
      })
      this.slotBytes = r.bytes
      this.shiftBytes = r.shift
      this.slotsReadAt = Date.now()
      this.state.slotsReadAt = new Date().toISOString()
      this.state.slotsStale = false
      this.state.activeSlot = r.active
      this.state.device = { ...base, firmware: r.info.firmware, dongleFirmware: r.info.dongleFirmware }
    } catch (e) {
      const asleep = e instanceof ProtocolError && (e.code === 'TIMEOUT' || e.code === 'ASLEEP' || e.code === 'OPEN_FAILED')
      this.state.device = { ...base, status: asleep ? 'asleep' : 'error', error: (e as Error).message }
      this.markStale()
    }
  }

  private markStale(): void {
    if (this.slotBytes.size) this.state.slotsStale = true
  }

  private async refreshLibrary(): Promise<void> {
    const { dir, source } = await resolveLibraryDir()
    const lib = this.state.library
    lib.dir = dir
    lib.isDefault = source === 'default'
    try {
      if (source !== 'default') {
        const st = await fs.stat(dir)
        if (!st.isDirectory()) throw new Error('not a folder')
      }
      const listing = await listProfiles(dir)
      this.libraryEntries = listing.entries
      lib.available = true
      lib.error = undefined
      lib.unreadable = listing.errors.map((e) => basename(e.file))
    } catch (e) {
      this.libraryEntries = []
      lib.available = false
      lib.error = `The library folder isn't available: ${dir} (${(e as Error).message})`
      lib.unreadable = []
    }
    const counts = new Map<string, number>()
    for (const e of this.libraryEntries) counts.set(e.profile.name.trim().toLowerCase(), (counts.get(e.profile.name.trim().toLowerCase()) ?? 0) + 1)
    lib.profiles = this.libraryEntries.map((e) => this.profileView(e, (counts.get(e.profile.name.trim().toLowerCase()) ?? 0) > 1))
  }

  private profileView(e: LibraryEntry, duplicateName: boolean): ProfileView {
    const p = e.profile
    const driver = getDriver(p.origin.model)
    let dec: DecodedBlock = { name: '', remaps: [], notes: [`Unknown model ${p.origin.model}`], usesShift: false }
    let shiftRemaps: RemapView[] = []
    try {
      if (driver) dec = driver.decode('1', fromHex(p.blocks.slot))
      if (driver && p.blocks.shift) shiftRemaps = remapViews(driver.decode('shift', fromHex(p.blocks.shift)).remaps)
    } catch (err) {
      dec = { ...dec, notes: [`Unreadable slot data: ${(err as Error).message}`] }
    }
    return {
      id: basename(e.file),
      name: p.name,
      game: p.game,
      notes: p.notes,
      model: p.origin.model,
      firmware: p.origin.firmware,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      remaps: remapViews(dec.remaps),
      decodedNotes: dec.notes,
      hasShift: !!p.blocks.shift,
      shiftRemaps,
      shiftMissing: dec.usesShift && !p.blocks.shift,
      duplicateName
    }
  }

  private recomputeSlots(): void {
    if (!this.slotBytes.size) {
      this.state.slots = null
      this.state.shift = null
      return
    }
    const driver = this.driver
    const mask = driver.hashMask('slot')
    const shiftHex = this.shiftBytes ? toHex(this.shiftBytes) : undefined
    let shift: ShiftView | null = null
    if (this.shiftBytes) {
      shift = {
        remaps: remapViews(driver.decode('shift', this.shiftBytes).remaps),
        matches: this.libraryEntries
          .filter((e) => e.profile.origin.model === driver.id && e.profile.blocks.shift === shiftHex)
          .map((e) => ({ id: basename(e.file), name: e.profile.name })),
        usedBy: [],
        restorable: this.state.shift?.restorable
      }
    }
    const slots: SlotView[] = []
    for (const b of driver.listBlocks().filter((b) => b.kind === 'slot')) {
      const bytes = this.slotBytes.get(b.id)
      if (!bytes) continue
      const dec = driver.decode(b.id, bytes)
      const hash = slotHash(driver, bytes)
      const m = this.libraryEntries.find((e) => e.profile.origin.model === driver.id && slotHash(driver, fromHex(e.profile.blocks.slot)) === hash)
      const view: SlotView = {
        id: b.id,
        label: b.label,
        remaps: remapViews(dec.remaps),
        notes: dec.notes,
        usesShift: dec.usesShift,
        match: m
          ? {
              id: basename(m.file),
              name: m.profile.name,
              vibrationDiffers: toHex(bytes) !== m.profile.blocks.slot && differsOnlyInMask(bytes, fromHex(m.profile.blocks.slot), mask)
            }
          : undefined
      }
      if (dec.usesShift) {
        shift?.usedBy.push({ id: b.id, label: b.label })
        if (m && shiftHex) {
          if (!m.profile.blocks.shift) view.shiftFit = 'unsaved'
          else if (m.profile.blocks.shift === shiftHex) view.shiftFit = 'own'
          else if (shift && shift.remaps.length === 0) view.shiftFit = 'empty'
          else {
            view.shiftFit = 'other'
            view.shiftOtherName = shift?.matches[0]?.name
          }
        }
      }
      slots.push(view)
    }
    this.state.slots = slots
    this.state.shift = shift
    void this.attachRestorable(slots, shift)
  }

  /** Fills in which slots (and the Shift layer) have a "Restore previous" backup (async; republishes when done). */
  private async attachRestorable(slots: SlotView[], shift: ShiftView | null): Promise<void> {
    if (!this.state.library.available) return
    let changed = false
    const targets: { id: string; view: { restorable?: { createdAt: string; replacedWith: string } } }[] = slots.map((s) => ({ id: s.id, view: s }))
    if (shift) targets.push({ id: 'shift', view: shift })
    for (const t of targets) {
      const b = await restorableBackup(this.state.library.dir, t.id).catch(() => undefined)
      const r = b ? { createdAt: b.backup.createdAt, replacedWith: b.backup.replacedWith } : undefined
      if (JSON.stringify(r) !== JSON.stringify(t.view.restorable)) {
        t.view.restorable = r
        changed = true
      }
    }
    if (changed) this.publish()
  }

  /** Slots that use Shift, with the profile each matches (if any). */
  private shiftUsers(): { id: string; label: string; name?: string }[] {
    return (this.state.slots ?? []).filter((s) => s.usesShift).map((s) => ({ id: s.id, label: s.label, name: s.match?.name }))
  }

  /** Where a Shift layer is already saved byte for byte, if anywhere (then no backup is needed). */
  private shiftSavedAs = (bytes: Uint8Array): string | undefined => {
    const hex = toHex(bytes)
    const e = this.libraryEntries.find((x) => x.profile.origin.model === this.driver.id && x.profile.blocks.shift === hex)
    return e ? `profile "${e.profile.name}" (its Shift layer)` : undefined
  }

  // ---------- helpers ----------

  private requireReady(write: boolean): FoundController {
    const d = this.state.device
    if (this.state.connectRunning !== 'no') throw new Error('GameSir Connect is running. Close it to continue.')
    if (!this.found || d.status !== 'ready') throw new Error(d.status === 'asleep' ? 'The controller is off or asleep. Switch it on and refresh.' : 'No controller is ready.')
    if (write && !this.found.driver.tested) throw new Error(`Writing to the ${this.found.driver.name} isn't proven on hardware yet.`)
    return this.found
  }

  private requireLibrary(): string {
    if (!this.state.library.available) throw new Error(this.state.library.error ?? 'The library folder is not available.')
    return this.state.library.dir
  }

  private entryById(id: string): LibraryEntry {
    if (basename(id) !== id || !id.toLowerCase().endsWith('.json')) throw new Error('Invalid profile id')
    const e = this.libraryEntries.find((x) => basename(x.file) === id)
    if (!e) throw new Error('That profile no longer exists. Refresh the library.')
    return e
  }

  /** target: a slot id, or 'shift' (then a profile source means that profile's own Shift layer). */
  private async resolveSource(target: string, ref: WriteSourceRef): Promise<WriteSource> {
    if (ref.kind === 'profile') {
      const p = this.entryById(ref.id).profile
      return target === 'shift' ? sourceFromProfileShift(p) : sourceFromProfile(p)
    }
    if (ref.kind === 'empty') {
      if (target !== 'shift') throw new Error('Only the Shift layer can be emptied.')
      return sourceEmptyShift(this.requireReady(false).driver)
    }
    const b = await restorableBackup(this.requireLibrary(), target)
    if (!b) throw new Error(`No backup to restore for ${target === 'shift' ? 'the Shift layer' : `slot ${target}`}.`)
    return sourceFromBackup(b.backup)
  }

  private remember(target: string, bytes: Uint8Array): void {
    if (target === 'shift') this.shiftBytes = bytes
    else this.slotBytes.set(target, bytes)
  }

  private async afterChange(rereadSlots: boolean): Promise<void> {
    if (rereadSlots) await this.refreshDevice(true)
    await this.refreshLibrary()
    this.recomputeSlots()
  }

  // ---------- slot operations ----------

  saveSlot(req: SaveRequest): Promise<Result<ProfileView>> {
    return this.exclusive(async () => {
      try {
        const dir = this.requireLibrary()
        const found = this.requireReady(false)
        const { driver } = found
        const name = req.name.trim()
        if (!name) throw new Error('Give the profile a name.')
        const r = await withController(found, async (t) => {
          const info = await driver.getInfo(t)
          const bytes = await driver.readBlock(t, req.slot)
          const dec = driver.decode(req.slot, bytes)
          // A slot that uses Shift takes the controller's current Shift layer with it (SPEC "Shift layers").
          const shift = dec.usesShift ? await driver.readBlock(t, 'shift') : undefined
          return { info, bytes, shift }
        })
        const now = new Date().toISOString()
        const profile: ProfileFile = {
          format: PROFILE_FORMAT,
          formatVersion: PROFILE_FORMAT_VERSION,
          name,
          game: req.game.trim(),
          notes: req.notes.trim(),
          createdAt: now,
          updatedAt: now,
          origin: { model: driver.id, driverVersion: driver.driverVersion, firmware: r.info.firmware, dongleFirmware: r.info.dongleFirmware, sourceBlock: req.slot },
          blocks: { slot: toHex(r.bytes), ...(r.shift ? { shift: toHex(r.shift) } : {}) },
          identityHash: slotHash(driver, r.bytes)
        }
        const saved = await saveProfile(dir, profile, { force: req.replace })
        this.slotBytes.set(req.slot, r.bytes)
        if (r.shift) this.shiftBytes = r.shift
        await this.afterChange(false)
        return ok(this.profileView(saved, false))
      } catch (e) {
        return fail(e)
      }
    })
  }

  planWrite(target: string, ref: WriteSourceRef): Promise<Result<PlanView>> {
    return this.exclusive(async () => {
      try {
        const found = this.requireReady(true)
        const { driver } = found
        const src = await this.resolveSource(target, ref)
        const p = await planWrite(found, target, src)
        const before = driver.decode(target, p.current)
        const after = driver.decode(target, p.target)
        this.remember(target, p.current)
        const view: PlanView = {
          slot: target,
          sourceLabel: src.label,
          before: remapViews(before.remaps),
          after: remapViews(after.remaps),
          beforeNotes: before.notes,
          afterNotes: after.notes,
          bytesChanged: p.ranges.reduce((n, r) => n + r.end - r.start, 0),
          ranges: p.ranges.length,
          packets: p.packets.length,
          warnings: p.warnings,
          noop: p.ranges.length === 0
        }
        if (target === 'shift') {
          view.shiftUsers = this.shiftUsers()
        } else if (ref.kind === 'profile') {
          const prof = this.entryById(ref.id).profile
          if (prof.blocks.shift) {
            const ss = sourceFromProfileShift(prof)
            const sp = await planWrite(found, 'shift', ss)
            this.shiftBytes = sp.current
            view.shift = {
              sourceLabel: ss.label,
              before: remapViews(driver.decode('shift', sp.current).remaps),
              after: remapViews(driver.decode('shift', sp.target).remaps),
              bytesChanged: sp.ranges.reduce((n, r) => n + r.end - r.start, 0),
              noop: sp.ranges.length === 0,
              otherUsers: this.shiftUsers().filter((u) => u.id !== target)
            }
          }
        }
        return ok(view)
      } catch (e) {
        return fail(e)
      }
    })
  }

  executeWrite(target: string, ref: WriteSourceRef, opts?: WriteOptionsView): Promise<WriteOutcome> {
    return this.exclusive(async () => {
      const backupFiles: string[] = []
      const done: string[] = []
      try {
        const found = this.requireReady(true)
        const dir = this.requireLibrary()
        const src = await this.resolveSource(target, ref)
        const progress = (block: 'slot' | 'shift') => (phase: WriteProgress['phase'], d: number, total: number) =>
          this.emitProgress({ block, phase, done: d, total })
        const r = await writeSlot(found, target, src, {
          reason: ref.kind === 'restore' ? 'restore' : 'load',
          libraryDir: dir,
          onProgress: progress(target === 'shift' ? 'shift' : 'slot')
        })
        if (r.backupFile) backupFiles.push(r.backupFile)
        if (ref.kind === 'empty') done.push(r.written ? 'The Shift layer is now empty.' : 'The Shift layer was already empty.')
        else done.push(r.written ? `${blockLabel(target)} now holds ${src.label}.` : `${blockLabel(target)} already held ${src.label}.`)

        // Deliberate, opt-in: the profile's own Shift layer comes along only when asked for.
        const prof = ref.kind === 'profile' && target !== 'shift' ? this.entryById(ref.id).profile : undefined
        if (opts?.withShift === true && prof?.blocks.shift) {
          const ss = sourceFromProfileShift(prof)
          const rs = await writeSlot(found, 'shift', ss, { reason: 'load', libraryDir: dir, onProgress: progress('shift') })
          if (rs.backupFile) backupFiles.push(rs.backupFile)
          done.push(rs.written ? `The Shift layer is now its own.` : `The Shift layer already was its own.`)
        }
        await this.afterChange(true)
        return { ok: true, message: `${done.join(' ')} All bytes verified.`, backupFiles }
      } catch (e) {
        await this.afterChange(true).catch(() => undefined)
        const prefix = done.length ? `${done.join(' ')} But then: ` : ''
        // A failure part-way through a write: say which block may be changed and where its backup is.
        const wf = e instanceof WriteFailure ? e : undefined
        if (wf?.backupFile) backupFiles.push(wf.backupFile)
        return { ok: false, message: prefix + (e as Error).message, backupFiles, failedBlock: wf?.target, restorable: !!wf?.backupFile }
      }
    })
  }

  // ---------- automatic Shift swap (opt-in; SPEC "Shift layers") ----------

  async setAutoShift(on: boolean): Promise<void> {
    if (on && !AUTO_SHIFT_AVAILABLE) throw new Error('Auto-swap is unavailable: watching the active slot suspends Shift on the controller.')
    const s = await loadSettings()
    s.autoShiftSwap = on
    await saveSettings(s)
    this.state.autoShift = on
    this.state.autoShiftStatus = undefined
    if (on) this.startAuto()
    else this.stopAuto()
    this.publish()
  }

  private startAuto(): void {
    if (this.autoTimer) return
    this.autoLastActive = undefined // the first check aligns the Shift layer with the current slot
    this.autoTimer = setInterval(() => void this.autoTick(), AUTO_SHIFT_MS)
  }

  private stopAuto(): void {
    if (this.autoTimer) clearInterval(this.autoTimer)
    this.autoTimer = undefined
  }

  private setAutoStatus(okay: boolean, message: string): void {
    this.state.autoShiftStatus = { at: new Date().toISOString(), ok: okay, message }
    this.publish()
  }

  /**
   * One check: which slot is active? If it changed (or this is the first check), and that slot
   * matches a library profile with its own Shift layer that isn't loaded, load it. Skips quietly
   * while GameSir Connect runs or the controller is off/asleep.
   */
  private async autoTick(): Promise<void> {
    if (this.autoTicking || !this.state.autoShift) return
    this.autoTicking = true
    try {
      await this.exclusive(async () => {
        const s = await scan()
        if (s.connectRunning !== 'no') return
        const ready = s.controllers.find((c) => c.detection.state === 'ready')
        if (!ready) {
          this.autoLastActive = undefined // re-align after the controller wakes
          return
        }
        // After sleep, Connect, or a failed read: do a normal full read first.
        if (this.state.device.status !== 'ready' || this.state.slotsStale || !this.slotBytes.size || !this.shiftBytes) {
          await this.refreshDevice(true)
          await this.refreshLibrary()
          this.recomputeSlots()
          this.publish()
          if (this.state.device.status !== 'ready' || this.state.slotsStale) return
        }
        const found = this.found ?? ready
        dbg('tick: open')
        // No heartbeat; the active-slot query alone. (Either one suspends Shift for a moment; see AUTO_SHIFT_AVAILABLE.)
        const active = await withController(found, (t) => found.driver.getActiveSlot(t), dbgPackets, { prepare: false })
        dbg(`tick: closed, active=${active}`)
        if (active < 1 || active > found.driver.slotCount) return
        const changed = active !== this.autoLastActive
        this.autoLastActive = active
        if (active !== this.state.activeSlot) {
          this.state.activeSlot = active
          this.publish()
        }
        if (changed) await this.autoSwapFor(found, String(active))
      }, true)
    } catch (e) {
      dbg(`tick: error ${(e as Error).message}`)
      const quiet = e instanceof ProtocolError && ['TIMEOUT', 'ASLEEP', 'OPEN_FAILED', 'CONNECT_RUNNING'].includes(e.code)
      if (!quiet) this.setAutoStatus(false, `Shift auto-swap failed: ${(e as Error).message}`)
      this.autoLastActive = undefined
    } finally {
      this.autoTicking = false
    }
  }

  private async autoSwapFor(found: FoundController, slotId: string): Promise<void> {
    const slot = this.state.slots?.find((s) => s.id === slotId)
    if (!slot?.usesShift || !slot.match) return
    const entry = this.libraryEntries.find((e) => basename(e.file) === slot.match!.id)
    if (!entry?.profile.blocks.shift) return
    if (this.shiftBytes && toHex(this.shiftBytes) === entry.profile.blocks.shift) return
    const dir = this.requireLibrary()
    this.state.busy = true
    this.publish()
    const r = await writeSlot(found, 'shift', sourceFromProfileShift(entry.profile), {
      reason: 'load',
      libraryDir: dir,
      savedElsewhere: this.shiftSavedAs
    })
    this.shiftBytes = r.plan.target
    await this.refreshLibrary()
    this.recomputeSlots()
    this.setAutoStatus(true, `${slot.label} is active: loaded the Shift layer of “${entry.profile.name}”.`)
  }

  // ---------- library operations ----------

  updateProfile(id: string, meta: ProfileMeta): Promise<Result<ProfileView>> {
    return this.exclusive(async () => {
      try {
        const dir = this.requireLibrary()
        const e = this.entryById(id)
        const name = meta.name.trim()
        if (!name) throw new Error('The name cannot be empty.')
        const clash = this.libraryEntries.find((x) => x !== e && x.profile.name.trim().toLowerCase() === name.toLowerCase())
        if (clash) throw new Error(`Another profile is already named "${clash.profile.name}".`)
        const updated: ProfileFile = { ...e.profile, name, game: meta.game.trim(), notes: meta.notes.trim(), updatedAt: new Date().toISOString() }
        let file = e.file
        if (name !== e.profile.name) {
          // Rename the file to match the new name when that file name is free.
          const target = join(dir, `${sanitizeFileName(name)}.json`)
          const free = target.toLowerCase() === e.file.toLowerCase() || !(await fs.access(target).then(() => true, () => false))
          if (free) file = target
        }
        await writeJson(file, updated)
        if (file !== e.file) await fs.unlink(e.file)
        await this.afterChange(false)
        return ok(this.profileView({ file, profile: updated }, false))
      } catch (err) {
        return fail(err)
      }
    })
  }

  duplicateProfile(id: string): Promise<Result<ProfileView>> {
    return this.exclusive(async () => {
      try {
        const dir = this.requireLibrary()
        const e = this.entryById(id)
        const names = new Set(this.libraryEntries.map((x) => x.profile.name.trim().toLowerCase()))
        let name = `${e.profile.name} copy`
        for (let i = 2; names.has(name.toLowerCase()); i++) name = `${e.profile.name} copy ${i}`
        const now = new Date().toISOString()
        const saved = await saveProfile(dir, { ...e.profile, name, createdAt: now, updatedAt: now })
        await this.afterChange(false)
        return ok(this.profileView(saved, false))
      } catch (err) {
        return fail(err)
      }
    })
  }

  deleteProfile(id: string): Promise<Result<void>> {
    return this.exclusive(async () => {
      try {
        this.requireLibrary()
        const e = this.entryById(id)
        // Recycle Bin when the folder supports it; some virtual drives don't, then delete.
        await shell.trashItem(e.file).catch(() => fs.unlink(e.file))
        await this.afterChange(false)
        return ok(undefined)
      } catch (err) {
        return fail(err)
      }
    })
  }

  importProfiles(): Promise<Result<{ imported: string[]; failed: string[] }>> {
    return this.exclusive(async () => {
      try {
        const dir = this.requireLibrary()
        const win = this.getWindow()
        const pick = await (win ? dialog.showOpenDialog(win, this.importOpts()) : dialog.showOpenDialog(this.importOpts()))
        if (pick.canceled) return ok({ imported: [], failed: [] })
        const imported: string[] = []
        const failed: string[] = []
        const names = new Set(this.libraryEntries.map((x) => x.profile.name.trim().toLowerCase()))
        for (const f of pick.filePaths) {
          try {
            const p = validateProfile(JSON.parse(await fs.readFile(f, 'utf8')))
            let name = p.name
            for (let i = 1; names.has(name.trim().toLowerCase()); i++) name = `${p.name} (imported${i > 1 ? ` ${i}` : ''})`
            names.add(name.toLowerCase())
            await saveProfile(dir, { ...p, name })
            imported.push(name)
          } catch (err) {
            failed.push(`${basename(f)}: ${(err as Error).message}`)
          }
        }
        await this.afterChange(false)
        return ok({ imported, failed })
      } catch (err) {
        return fail(err)
      }
    })
  }

  private importOpts(): Electron.OpenDialogOptions {
    return { title: 'Import profiles', filters: [{ name: 'Profiles', extensions: ['json'] }], properties: ['openFile', 'multiSelections'] }
  }

  exportProfile(id: string): Promise<Result<string | null>> {
    return this.exclusive(async () => {
      try {
        const e = this.entryById(id)
        const opts: Electron.SaveDialogOptions = {
          title: 'Export profile',
          defaultPath: `${sanitizeFileName(e.profile.name)}.json`,
          filters: [{ name: 'Profile', extensions: ['json'] }]
        }
        const win = this.getWindow()
        const r = await (win ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts))
        if (r.canceled || !r.filePath) return ok(null)
        await fs.copyFile(e.file, r.filePath)
        return ok(r.filePath)
      } catch (err) {
        return fail(err)
      }
    })
  }

  /** Button tester open/closed. While open, nothing is read from the controller; on close, catch up. */
  async setTesting(on: boolean): Promise<void> {
    this.testing = on
    if (!on) await this.refresh(false)
  }

  /** Hook up self-update: the updater reports its status here, and the API drives it. */
  attachUpdater(start: (onChange: (u: UpdateView) => void) => Updater | undefined): void {
    this.updater = start((u) => {
      this.state.update = u
      this.publish()
    })
  }

  async checkForUpdates(): Promise<void> {
    await this.updater?.check()
  }

  /** Restart into the update, from the queue so it never cuts a controller write short. */
  installUpdate(): Promise<Result<void>> {
    return this.exclusive(async () => {
      try {
        if (!this.updater || this.state.update.status !== 'ready') throw new Error('No update is ready to install.')
        this.dispose()
        this.updater.install()
        return ok(undefined)
      } catch (e) {
        return fail(e)
      }
    })
  }

  /**
   * Launch GameSir Connect (to edit remaps). Runs in the queue so it never starts during a
   * controller operation, and marks Connect as running at once so nothing opens the device after.
   */
  openGameSirConnect(): Promise<Result<void>> {
    return this.exclusive(async () => {
      try {
        if (!this.connectPath) throw new Error('GameSir Connect doesn’t seem to be installed.')
        const err = await shell.openPath(this.connectPath)
        if (err) throw new Error(`Couldn’t open GameSir Connect: ${err}`)
        this.state.connectRunning = 'yes'
        this.lastScanKey = '' // the next status check confirms (or corrects) this
        return ok(undefined)
      } catch (e) {
        return fail(e)
      }
    })
  }

  async openLibraryFolder(): Promise<void> {
    if (this.state.library.available) await shell.openPath(this.state.library.dir)
  }

  chooseLibraryFolder(copyExisting: boolean): Promise<Result<string | null>> {
    return this.exclusive(async () => {
      try {
        const opts: Electron.OpenDialogOptions = { title: 'Choose the profile library folder', properties: ['openDirectory', 'createDirectory'] }
        const win = this.getWindow()
        const r = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts))
        if (r.canceled || !r.filePaths[0]) return ok(null)
        const target = await checkLibraryDir(r.filePaths[0])
        if (copyExisting && this.state.library.available && target.toLowerCase() !== this.state.library.dir.toLowerCase()) {
          for (const e of this.libraryEntries) await saveProfile(target, e.profile).catch(() => undefined)
        }
        const s = await loadSettings()
        s.libraryDir = target
        await saveSettings(s)
        await this.afterChange(false)
        return ok(target)
      } catch (err) {
        return fail(err)
      }
    })
  }

  resetLibraryFolder(): Promise<Result<string>> {
    return this.exclusive(async () => {
      try {
        const s = await loadSettings()
        delete s.libraryDir
        await saveSettings(s)
        await this.afterChange(false)
        return ok(this.state.library.dir)
      } catch (err) {
        return fail(err)
      }
    })
  }

  async setTheme(theme: ThemeSetting): Promise<void> {
    const s = await loadSettings()
    s.theme = theme
    await saveSettings(s)
    this.state.theme = theme
    this.publish()
  }

  /** The API surface the preload exposes (minus the event subscriptions). */
  api(): Omit<GsccaApi, 'onState' | 'onProgress'> {
    return {
      getState: async () => this.getState(),
      refresh: (full) => this.refresh(full),
      saveSlot: (r) => this.saveSlot(r),
      planWrite: (t, r) => this.planWrite(t, r),
      executeWrite: (t, r, o) => this.executeWrite(t, r, o),
      updateProfile: (i, m) => this.updateProfile(i, m),
      duplicateProfile: (i) => this.duplicateProfile(i),
      deleteProfile: (i) => this.deleteProfile(i),
      importProfiles: () => this.importProfiles(),
      exportProfile: (i) => this.exportProfile(i),
      openLibraryFolder: () => this.openLibraryFolder(),
      openGameSirConnect: () => this.openGameSirConnect(),
      checkForUpdates: () => this.checkForUpdates(),
      setTesting: (on) => this.setTesting(on),
      installUpdate: () => this.installUpdate(),
      chooseLibraryFolder: (c) => this.chooseLibraryFolder(c),
      resetLibraryFolder: () => this.resetLibraryFolder(),
      setTheme: (t) => this.setTheme(t),
      setAutoShift: (on) => this.setAutoShift(on)
    }
  }
}
