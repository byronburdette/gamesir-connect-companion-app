// Load and restore operations shared by the CLI and the Electron app (no Electron imports).
// Order for every write: read current → back up to the library folder → write changed ranges →
// read back → compare all bytes. No backup, no write: the only exception is when the caller shows
// the current contents are already saved byte for byte in a library profile (Shift auto-swap).

import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { diffRanges, type Range } from '../protocol/diff'
import { withController, type FoundController } from '../protocol/session'
import type { DeviceInfo, Driver, Transport } from '../protocol/types'
import { ProtocolError } from '../protocol/types'

/** A write that failed after the block may have changed: carries the block and its backup, for recovery. */
export class WriteFailure extends ProtocolError {
  constructor(
    message: string,
    code: ProtocolError['code'],
    readonly target: string,
    readonly backupFile?: string
  ) {
    super(message, code)
  }
}
import { backupsDirFor } from '../library/paths'
import { fromHex, toHex, type ProfileFile } from '../library/profile'
import type { PacketLog } from '../protocol/hid-transport'

export const BACKUP_FORMAT = 'gscca-backup'

export interface BackupFile {
  format: typeof BACKUP_FORMAT
  formatVersion: 1
  createdAt: string
  model: string
  driverVersion: string
  firmware: string
  dongleFirmware?: string
  /** Block id: '1'-'4' or 'shift'. */
  slot: string
  /** Why the backup was made: before loading a profile, or before restoring a backup. */
  reason: 'load' | 'restore'
  /** What replaced the backed-up contents. */
  replacedWith: string
  blocks: { slot: string }
}

export interface BackupEntry {
  file: string
  backup: BackupFile
}

export async function listBackups(libraryDir: string, slot?: string): Promise<BackupEntry[]> {
  const dir = backupsDirFor(libraryDir)
  let files: string[]
  try {
    files = await fs.readdir(dir)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  const out: BackupEntry[] = []
  for (const f of files.filter((f) => /^(slot\w+|shift)-.*\.json$/i.test(f))) {
    try {
      const backup = JSON.parse(await fs.readFile(join(dir, f), 'utf8')) as BackupFile
      if (backup.format !== BACKUP_FORMAT) continue
      if (slot && backup.slot !== slot) continue
      out.push({ file: join(dir, f), backup })
    } catch {
      // unreadable backup files are skipped
    }
  }
  return out.sort((a, b) => b.backup.createdAt.localeCompare(a.backup.createdAt)) // newest first
}

/** "Restore previous": the newest backup taken before a *load* (restores don't count, so repeating restore is a no-op). */
export async function restorableBackup(libraryDir: string, slot: string): Promise<BackupEntry | undefined> {
  return (await listBackups(libraryDir, slot)).find((b) => b.backup.reason === 'load')
}

async function writeBackup(libraryDir: string, b: Omit<BackupFile, 'format' | 'formatVersion' | 'createdAt'>): Promise<string> {
  const dir = backupsDirFor(libraryDir)
  await fs.mkdir(dir, { recursive: true })
  const createdAt = new Date().toISOString()
  const prefix = /^\d+$/.test(b.slot) ? `slot${b.slot}` : b.slot // slot4-…, shift-…
  const file = join(dir, `${prefix}-${createdAt.replace(/[:.]/g, '-')}.json`)
  const data: BackupFile = { format: BACKUP_FORMAT, formatVersion: 1, createdAt, ...b }
  const tmp = `${file}.tmp-${process.pid}`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file)
  // Read it back: a backup that can't be read is no backup.
  const check = JSON.parse(await fs.readFile(file, 'utf8')) as BackupFile
  if (check.blocks.slot !== data.blocks.slot) throw new Error(`Backup verification failed: ${file}`)
  return file
}

export interface WritePlan {
  slot: string
  current: Uint8Array
  target: Uint8Array
  ranges: Range[]
  packets: number[][]
  info: DeviceInfo
  warnings: string[]
}

export interface WriteSource {
  /** Human label, e.g. 'profile "Elden Ring"' or 'backup from 2026-12-13 18:23'. */
  label: string
  model: string
  firmware?: string
  bytes: Uint8Array
  /**
   * Instead of fixed bytes: work the target out from the block as just read (e.g. an empty Shift
   * layer keeps the current stick settings). `bytes` is then ignored. `onlyFor` limits the target.
   */
  fromCurrent?: (current: Uint8Array) => Uint8Array
  onlyFor?: string
}

/** An empty Shift layer, made from whatever Shift layer is on the controller when it's written. */
export function sourceEmptyShift(driver: Driver): WriteSource {
  const make = driver.emptyShift
  if (!make) throw new ProtocolError(`${driver.name} can't make an empty Shift layer.`, 'REFUSED')
  return { label: 'an empty Shift layer', model: driver.id, bytes: new Uint8Array(0), fromCurrent: (c) => make(c), onlyFor: 'shift' }
}

export function sourceFromProfile(p: ProfileFile): WriteSource {
  return { label: `profile "${p.name}"`, model: p.origin.model, firmware: p.origin.firmware, bytes: fromHex(p.blocks.slot) }
}

/** A profile's own Shift layer (SPEC.md "Shift layers"). */
export function sourceFromProfileShift(p: ProfileFile): WriteSource {
  if (!p.blocks.shift) throw new ProtocolError(`Profile "${p.name}" has no Shift layer saved with it.`, 'REFUSED')
  return { label: `the Shift layer of profile "${p.name}"`, model: p.origin.model, firmware: p.origin.firmware, bytes: fromHex(p.blocks.shift) }
}

export function sourceFromBackup(b: BackupFile): WriteSource {
  return { label: `backup from ${b.createdAt}`, model: b.model, firmware: b.firmware, bytes: fromHex(b.blocks.slot) }
}

function checkCompatible(driver: Driver, slot: string, src: WriteSource): number {
  if (src.model !== driver.id) throw new ProtocolError(`${src.label} is for model ${src.model}, but the connected controller is ${driver.id}. Refusing to load it.`, 'REFUSED')
  // Targets: the slots and the Shift layer. Never Light (global, cosmetic, not in profiles).
  const b = driver.listBlocks().find((x) => x.id === slot && (x.kind === 'slot' || x.kind === 'shift'))
  if (!b) throw new ProtocolError(`Target must be a slot (1-${driver.slotCount}) or the Shift layer`, 'REFUSED')
  if (!b.writable) throw new ProtocolError(`${b.label} is not writable`, 'REFUSED')
  if (src.onlyFor && src.onlyFor !== slot) throw new ProtocolError(`${src.label} can only be written to ${src.onlyFor}`, 'REFUSED')
  if (!src.fromCurrent && src.bytes.length !== b.size) throw new ProtocolError(`${src.label} has ${src.bytes.length} bytes; ${b.label} needs ${b.size}`, 'REFUSED')
  return b.size
}

async function plan(t: Transport, driver: Driver, slot: string, src: WriteSource): Promise<WritePlan> {
  const size = checkCompatible(driver, slot, src)
  const info = await driver.getInfo(t)
  const current = await driver.readBlock(t, slot)
  const target = src.fromCurrent ? src.fromCurrent(current) : src.bytes
  if (target.length !== size) throw new ProtocolError(`${src.label} has ${target.length} bytes; ${slot} needs ${size}`, 'REFUSED')
  const ranges = diffRanges(current, target)
  const packets = ranges.flatMap((r) => driver.planWrite(slot, r.start, target.subarray(r.start, r.end)))
  const warnings: string[] = []
  if (src.firmware && src.firmware !== info.firmware) warnings.push(`${src.label} was saved on firmware ${src.firmware}; the controller has ${info.firmware}.`)
  return { slot, current, target, ranges, packets, info, warnings }
}

/** Read the slot and work out what a write would change. Read-only. */
export async function planWrite(found: FoundController, slot: string, src: WriteSource, log?: PacketLog): Promise<WritePlan> {
  checkCompatible(found.driver, slot, src) // refuse before opening the device
  return withController(found, (t) => plan(t, found.driver, slot, src), log)
}

export interface WriteResult {
  plan: WritePlan
  backupFile?: string
  /** Set instead of backupFile when no backup was needed: where the previous contents are already saved. */
  alreadySavedAs?: string
  written: boolean
}

export interface WriteOptions {
  reason: 'load' | 'restore'
  libraryDir: string
  /** Required while the driver isn't marked tested on real hardware. */
  allowUntested?: boolean
  onProgress?: (phase: 'backup' | 'write' | 'verify', done: number, total: number) => void
  log?: PacketLog
  /**
   * Skip the backup when this returns a description of where the current contents are already
   * saved byte for byte (e.g. 'profile "Elden Ring"'). Anything else is backed up as usual.
   */
  savedElsewhere?: (current: Uint8Array) => string | undefined
}

/**
 * Write `src` into `slot`: one session that re-reads the slot (so the plan is never stale), backs it
 * up, writes only the changed ranges, then reads the whole slot back and compares every byte.
 */
export async function writeSlot(found: FoundController, slot: string, src: WriteSource, opts: WriteOptions): Promise<WriteResult> {
  const { driver } = found
  if (!driver.tested && !opts.allowUntested)
    throw new ProtocolError(`Writing to the ${driver.name} isn't proven on hardware yet; it needs an explicit unlock.`, 'REFUSED')
  checkCompatible(driver, slot, src) // refuse before opening the device
  return withController(found, async (t) => {
    const p = await plan(t, driver, slot, src)
    if (!p.ranges.length) return { plan: p, written: false }

    opts.onProgress?.('backup', 0, 1)
    const alreadySavedAs = opts.savedElsewhere?.(p.current)
    const backupFile = alreadySavedAs ? undefined : await writeBackup(opts.libraryDir, {
      model: driver.id,
      driverVersion: driver.driverVersion,
      firmware: p.info.firmware,
      dongleFirmware: p.info.dongleFirmware,
      slot,
      reason: opts.reason,
      replacedWith: src.label,
      blocks: { slot: toHex(p.current) }
    })
    opts.onProgress?.('backup', 1, 1)

    const total = p.ranges.reduce((n, r) => n + r.end - r.start, 0)
    let done = 0
    try {
      // Dev-only fault injection to test recovery: GSCCA_TEST_INTERRUPT_AFTER_RANGES=N stops after N ranges.
      const stopAfter = Number(process.env['GSCCA_TEST_INTERRUPT_AFTER_RANGES'] ?? NaN)
      for (const [i, r] of p.ranges.entries()) {
        if (i === stopAfter) throw new ProtocolError('Simulated interruption (GSCCA_TEST_INTERRUPT_AFTER_RANGES)', 'TIMEOUT')
        await driver.writeRange(t, slot, r.start, p.target.subarray(r.start, r.end), (d) => opts.onProgress?.('write', done + d, total))
        done += r.end - r.start
      }
    } catch (e) {
      throw new WriteFailure(
        `Writing was interrupted after ${done} of ${total} bytes: ${(e as Error).message}. The block may be partly changed; its previous contents are in ${backupFile ?? alreadySavedAs} (use restore).`,
        e instanceof ProtocolError ? e.code : 'BAD_REPLY',
        slot,
        backupFile
      )
    }

    const after = await driver.readBlock(t, slot, (d, n) => opts.onProgress?.('verify', d, n))
    const bad: number[] = []
    for (let i = 0; i < after.length; i++) if (after[i] !== p.target[i]) bad.push(i)
    if (bad.length)
      throw new WriteFailure(
        `Read-back check FAILED: ${bad.length} byte(s) differ (first at 0x${bad[0].toString(16)}). Previous contents: ${backupFile ?? alreadySavedAs}`,
        'BAD_REPLY',
        slot,
        backupFile
      )
    return { plan: p, backupFile, alreadySavedAs, written: true }
  }, opts.log)
}
