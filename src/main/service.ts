// Main-process service: owns app state, serialises every device operation, and exposes the IPC API.
// All controller and file logic comes from src/protocol, src/core and src/library (step 2-3 code);
// nothing protocol-specific lives here.

import { BrowserWindow, dialog, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { DRIVERS, getDriver, scan, withController, type FoundController } from '../protocol/session'
import type { DecodedBlock, Driver, Remap } from '../protocol/types'
import { ProtocolError } from '../protocol/types'
import { differsOnlyInMask, fromHex, slotHash, toHex, validateProfile, PROFILE_FORMAT, PROFILE_FORMAT_VERSION, type ProfileFile } from '../library/profile'
import { listProfiles, sanitizeFileName, saveProfile, writeJson, type LibraryEntry } from '../library/library'
import { checkLibraryDir, loadSettings, resolveLibraryDir, saveSettings } from '../library/settings'
import { planWrite, restorableBackup, sourceFromBackup, sourceFromProfile, writeSlot, type WriteSource } from '../core/operations'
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
  SlotView,
  ThemeSetting,
  WriteOutcome,
  WriteProgress,
  WriteSourceRef
} from '../shared/api'

const SLOT_REREAD_MS = 60_000

const hex4 = (n: number) => n.toString(16).padStart(4, '0').toUpperCase()

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const fail = (e: unknown): { ok: false; error: string; code?: string } => ({
  ok: false,
  error: (e as Error)?.message ?? String(e),
  code: e instanceof ProtocolError ? e.code : undefined
})

function remapViews(rs: Remap[]): RemapView[] {
  return rs.map((r) => ({ ...r }))
}

export class AppService {
  private found?: FoundController
  private driver: Driver = DRIVERS[0]
  private slotBytes = new Map<string, Uint8Array>()
  private slotsReadAt = 0
  private queue: Promise<unknown> = Promise.resolve()
  private libraryEntries: LibraryEntry[] = []
  private state: AppState = {
    connectRunning: 'no',
    device: { status: 'loading' },
    slots: null,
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
    this.state.theme = (await loadSettings().catch(() => ({ theme: undefined }))).theme ?? 'system'
  }

  getState(): AppState {
    return this.state
  }

  private publish(): AppState {
    this.emitState(this.state)
    return this.state
  }

  /** Run device/file operations one at a time; the UI shows `busy` meanwhile. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      this.state.busy = true
      this.publish()
      try {
        return await fn()
      } finally {
        this.state.busy = false
        this.publish()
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

  private async refreshDevice(full: boolean): Promise<void> {
    let s
    try {
      s = await scan()
    } catch (e) {
      this.state.device = { status: 'error', error: (e as Error).message }
      return
    }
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
    try {
      const r = await withController(ready, async (t) => {
        const info = await driver.getInfo(t)
        const active = await driver.getActiveSlot(t)
        const bytes = new Map<string, Uint8Array>()
        for (const b of driver.listBlocks().filter((b) => b.kind === 'slot')) bytes.set(b.id, await driver.readBlock(t, b.id))
        return { info, active, bytes }
      })
      this.slotBytes = r.bytes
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
    try {
      if (driver) dec = driver.decode('1', fromHex(p.blocks.slot))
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
      duplicateName
    }
  }

  private recomputeSlots(): void {
    if (!this.slotBytes.size) {
      this.state.slots = null
      return
    }
    const driver = this.driver
    const mask = driver.hashMask('slot')
    const slots: SlotView[] = []
    for (const b of driver.listBlocks().filter((b) => b.kind === 'slot')) {
      const bytes = this.slotBytes.get(b.id)
      if (!bytes) continue
      const dec = driver.decode(b.id, bytes)
      const hash = slotHash(driver, bytes)
      const m = this.libraryEntries.find((e) => e.profile.origin.model === driver.id && slotHash(driver, fromHex(e.profile.blocks.slot)) === hash)
      slots.push({
        id: b.id,
        label: b.label,
        remaps: remapViews(dec.remaps),
        notes: dec.notes,
        match: m
          ? {
              id: basename(m.file),
              name: m.profile.name,
              vibrationDiffers: toHex(bytes) !== m.profile.blocks.slot && differsOnlyInMask(bytes, fromHex(m.profile.blocks.slot), mask)
            }
          : undefined
      })
    }
    this.state.slots = slots
    void this.attachRestorable(slots)
  }

  /** Fills in which slots have a "Restore previous" backup (async; republishes when done). */
  private async attachRestorable(slots: SlotView[]): Promise<void> {
    if (!this.state.library.available) return
    let changed = false
    for (const s of slots) {
      const b = await restorableBackup(this.state.library.dir, s.id).catch(() => undefined)
      const r = b ? { createdAt: b.backup.createdAt, replacedWith: b.backup.replacedWith } : undefined
      if (JSON.stringify(r) !== JSON.stringify(s.restorable)) {
        s.restorable = r
        changed = true
      }
    }
    if (changed) this.publish()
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

  private async resolveSource(slot: string, ref: WriteSourceRef): Promise<WriteSource> {
    if (ref.kind === 'profile') return sourceFromProfile(this.entryById(ref.id).profile)
    const b = await restorableBackup(this.requireLibrary(), slot)
    if (!b) throw new Error(`No backup to restore for slot ${slot}.`)
    return sourceFromBackup(b.backup)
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
        await this.afterChange(false)
        return ok(this.profileView(saved, false))
      } catch (e) {
        return fail(e)
      }
    })
  }

  planWrite(slot: string, ref: WriteSourceRef): Promise<Result<PlanView>> {
    return this.exclusive(async () => {
      try {
        const found = this.requireReady(true)
        const src = await this.resolveSource(slot, ref)
        const p = await planWrite(found, slot, src)
        const before = found.driver.decode(slot, p.current)
        const after = found.driver.decode(slot, p.target)
        this.slotBytes.set(slot, p.current)
        return ok({
          slot,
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
        })
      } catch (e) {
        return fail(e)
      }
    })
  }

  executeWrite(slot: string, ref: WriteSourceRef): Promise<WriteOutcome> {
    return this.exclusive(async () => {
      try {
        const found = this.requireReady(true)
        const dir = this.requireLibrary()
        const src = await this.resolveSource(slot, ref)
        const r = await writeSlot(found, slot, src, {
          reason: ref.kind === 'restore' ? 'restore' : 'load',
          libraryDir: dir,
          onProgress: (phase, done, total) => this.emitProgress({ phase, done, total })
        })
        await this.afterChange(true)
        return r.written
          ? { ok: true, message: `Slot ${slot} now holds ${src.label}. All bytes verified.`, backupFile: r.backupFile }
          : { ok: true, message: `Slot ${slot} already held ${src.label}; nothing was written.` }
      } catch (e) {
        await this.afterChange(true).catch(() => undefined)
        return { ok: false, message: (e as Error).message }
      }
    })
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
      planWrite: (s, r) => this.planWrite(s, r),
      executeWrite: (s, r) => this.executeWrite(s, r),
      updateProfile: (i, m) => this.updateProfile(i, m),
      duplicateProfile: (i) => this.duplicateProfile(i),
      deleteProfile: (i) => this.deleteProfile(i),
      importProfiles: () => this.importProfiles(),
      exportProfile: (i) => this.exportProfile(i),
      openLibraryFolder: () => this.openLibraryFolder(),
      chooseLibraryFolder: (c) => this.chooseLibraryFolder(c),
      resetLibraryFolder: () => this.resetLibraryFolder(),
      setTheme: (t) => this.setTheme(t)
    }
  }
}
