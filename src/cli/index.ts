// gscca: command-line tool on the protocol module. Runs on Electron's Node via gscca.cmd.
// Step 2 (read path): list, save, dump, verify, selftest. Writing arrives in step 3.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { decodeRaw, SLOT_SIZE } from '../protocol/drivers/cyclone2/decode'
import { cyclone2 } from '../protocol/drivers/cyclone2'
import { scan, withController, type FoundController } from '../protocol/session'
import type { DecodedBlock, Driver, Remap } from '../protocol/types'
import { ProtocolError } from '../protocol/types'
import type { PacketLog } from '../protocol/hid-transport'
import { findProfile, listProfiles, saveProfile, sanitizeFileName, writeJson } from '../library/library'
import { listBackups, planWrite, restorableBackup, sourceFromBackup, sourceFromProfile, sourceFromProfileShift, sourceEmptyShift, writeSlot, type WritePlan, type WriteSource } from '../core/operations'
import { diffRanges } from '../protocol/diff'
import { appDataDir, dumpsDir, profilesDir } from '../library/paths'
import { checkLibraryDir, loadSettings, requireLibraryDir, resolveLibraryDir, saveSettings } from '../library/settings'
import {
  PROFILE_FORMAT,
  PROFILE_FORMAT_VERSION,
  differsOnlyInMask,
  fromHex,
  slotHash,
  toHex,
  type ProfileFile
} from '../library/profile'

// ---------- argument parsing ----------

interface Args {
  cmd: string
  positional: string[]
  flags: Record<string, string | true>
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = []
  const flags: Record<string, string | true> = {}
  const valued = new Set(['game', 'notes', 'library', 'dump', 'log', 'vuex', 'timeout'])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const key = a.slice(2)
      if (valued.has(key)) {
        if (i + 1 >= argv.length) usage(`--${key} needs a value`)
        flags[key] = argv[++i]
      } else flags[key] = true
    } else positional.push(a)
  }
  return { cmd: positional.shift() ?? 'help', positional, flags }
}

function usage(error?: string): never {
  if (error) console.error(`Error: ${error}\n`)
  console.log(`GameSir Connect Companion App CLI (unofficial; not affiliated with GameSir)

Usage: gscca <command> [options]

  list                      Controller status, firmware, active slot, and each slot's
                            remaps and matching library profile
  save <slot> <name>        Save slot 1-4 to the library as <name>
       [--game G] [--notes N] [--force]   (--force replaces a profile with the same name)
  dump                      Read every block (slots, Shift, Light) into a dump file
  verify [--dump FILE]      Compare the latest dump with GameSir Connect's main.log
                            and vuex.json (run with GameSir Connect open; files only)
  selftest                  Offline checks (decoder, hashing, file names); no hardware
  diff <name> <slot>        Show what loading profile <name> into <slot> would change
  load <name> <slot>        Load a library profile into slot 1-4. Shows the plan and the exact
       [--dry-run] [--yes]  packets; only writes with --yes. Backs up the slot first, then
       [--shift|--no-shift] reads it back and checks every byte. A profile saved with its own
                            Shift layer needs --shift (load that layer too) or --no-shift.
  load-shift <name>         Load only the Shift layer saved with profile <name>
       [--dry-run] [--yes]  (the controller has one Shift layer, shared by every slot)
  unload-shift [--dry-run] [--yes]  Empty the Shift layer: holding Shift then gives plain
                            gamepad input (backed up first; undo with restore shift)
  restore <slot|shift> [--yes]  Put back what the last load replaced (newest backup)
  backups [slot]            List backups in the library's backups folder
  status                    ready / asleep / not_found (enumeration only)
  wait-awake [--timeout S]  Wait until the controller is awake (enumeration only)
  library                   Show where the profile library is stored
  library set <folder> [--copy]   Store profiles in <folder> (e.g. a Google Drive folder);
                            --copy brings the current profiles along (originals are kept)
  library reset             Go back to the default folder

Options: --library DIR (profile folder), --json, --debug (print HID packets)
Data folder: ${appDataDir()} (override with GSCCA_HOME)
Writes need --yes${cyclone2.tested ? '' : ' and --allow-untested (writes not yet proven on hardware)'}.`)
  process.exit(error ? 2 : 0)
}

// ---------- formatting ----------

function formatRemap(driver: Driver, r: Remap): string {
  const n = (c: string) => driver.buttonNames[c] ?? c
  let s = r.disabled ? `[${n(r.from)}] disabled` : r.to.length ? `[${n(r.from)}]→${r.to.map((c) => `[${n(c)}]`).join('+')}` : `[${n(r.from)}]`
  const extras = [r.turbo && 'turbo', r.toggle && 'toggle', r.macroSteps && `macro ${r.macroSteps} steps`].filter(Boolean)
  if (extras.length) s += ` (${extras.join(', ')})`
  return s
}

function summary(driver: Driver, d: DecodedBlock): string {
  const parts = d.remaps.map((r) => formatRemap(driver, r))
  return parts.length ? parts.join(', ') : 'no remaps'
}

const fmtVidPid = (v: number, p: number) => `${v.toString(16).padStart(4, '0').toUpperCase()}:${p.toString(16).padStart(4, '0').toUpperCase()}`

// ---------- device helpers ----------

async function requireController(): Promise<FoundController> {
  const s = await scan()
  if (s.connectRunning === 'yes') throw new ProtocolError('GameSir Connect is running. Close it to continue.', 'CONNECT_RUNNING')
  const ready = s.controllers.find((c) => c.detection.state === 'ready')
  if (ready) return ready
  if (s.controllers.length) throw new ProtocolError('The dongle is plugged in but the controller is off, asleep or not paired. Switch it on.', 'ASLEEP')
  if (s.unsupported.length)
    throw new ProtocolError(`Unsupported model: ${s.unsupported.map((u) => `${u.product ?? '?'} (${fmtVidPid(u.vendorId, u.productId)})`).join(', ')}`, 'UNSUPPORTED')
  throw new ProtocolError('No supported controller or dongle found.', 'NOT_FOUND')
}

function packetLogger(flags: Args['flags']): PacketLog | undefined {
  if (!flags.debug) return undefined
  return (dir, bytes) => {
    const arr = Array.from(bytes)
    let end = arr.length
    while (end > 8 && arr[end - 1] === 0) end--
    console.error(`  ${dir === 'out' ? '>>' : dir === 'in' ? '<<' : '..'} ${arr.slice(0, end).map((x) => x.toString(16).padStart(2, '0')).join(' ')}`)
  }
}

// ---------- commands ----------

async function cmdList(a: Args): Promise<void> {
  const s = await scan()
  const json: Record<string, unknown> = { connectRunning: s.connectRunning, unsupported: s.unsupported }
  const say = (line: string) => !a.flags.json && console.log(line)

  if (s.connectRunning === 'yes') say('⚠ GameSir Connect is running: the controller will not be opened. Close it to continue.')
  if (s.connectRunning === 'unknown') say("⚠ Couldn't check whether GameSir Connect is running; the controller will not be opened.")
  for (const u of s.unsupported) say(`Unsupported model: ${u.product ?? 'unknown'} (${fmtVidPid(u.vendorId, u.productId)})`)

  const found = s.controllers.find((c) => c.detection.state === 'ready') ?? s.controllers[0]
  if (!found) {
    say(s.unsupported.length ? '' : 'No supported controller or dongle found.')
    json.status = 'not_found'
    if (a.flags.json) console.log(JSON.stringify(json, null, 2))
    return
  }
  const { driver, detection } = found
  const d = detection.device
  json.model = driver.id
  json.connection = detection.connection
  json.vidpid = fmtVidPid(d.vendorId, d.productId)
  if (detection.state === 'asleep') {
    say(`${driver.name}: dongle plugged in (${json.vidpid}, dongle firmware ${detection.enumeratedFirmware}), controller off / asleep / not paired.`)
    json.status = 'asleep'
    json.dongleFirmware = detection.enumeratedFirmware
    if (a.flags.json) console.log(JSON.stringify(json, null, 2))
    return
  }
  if (s.connectRunning !== 'no') {
    say(`${driver.name}: connected via ${detection.connection === 'wired' ? 'USB cable' : '2.4 GHz dongle'} (${json.vidpid}).`)
    json.status = 'connect_running'
    if (a.flags.json) console.log(JSON.stringify(json, null, 2))
    return
  }

  const lib = await listProfiles(await libraryDir(a))
  const seen = new Map<string, { name: string; count: number }>()
  for (const e of lib.entries) {
    const k = e.profile.name.trim().toLowerCase()
    seen.set(k, { name: e.profile.name, count: (seen.get(k)?.count ?? 0) + 1 })
  }
  for (const { name, count } of seen.values())
    if (count > 1) say(`⚠ ${count} profiles are named "${name}" (a sync conflict copy?). Rename or delete the extras.`)
  const result = await withController(found, async (t) => {
    const info = await driver.getInfo(t)
    const active = await driver.getActiveSlot(t)
    const slots: { id: string; bytes: Uint8Array }[] = []
    for (const b of driver.listBlocks().filter((b) => b.kind === 'slot')) slots.push({ id: b.id, bytes: await driver.readBlock(t, b.id) })
    const shift = driver.listBlocks().some((b) => b.kind === 'shift') ? await driver.readBlock(t, 'shift') : undefined
    return { info, active, slots, shift }
  }, packetLogger(a.flags))
  const shiftHex = result.shift ? toHex(result.shift) : undefined
  const shiftOwners = shiftHex ? lib.entries.filter((e) => e.profile.origin.model === driver.id && e.profile.blocks.shift === shiftHex) : []

  say(`${driver.name}: connected via ${detection.connection === 'wired' ? 'USB cable' : '2.4 GHz dongle'} (${json.vidpid}). Firmware ${result.info.firmware}${result.info.dongleFirmware ? `, dongle ${result.info.dongleFirmware}` : ''}.`)
  say(`Active slot: ${result.active === 5 ? 'Shift layer' : result.active}`)
  json.status = 'ready'
  json.firmware = result.info.firmware
  json.dongleFirmware = result.info.dongleFirmware
  json.activeSlot = result.active
  const slotsJson: unknown[] = []
  for (const { id, bytes } of result.slots) {
    const dec = driver.decode(id, bytes)
    const hash = slotHash(driver, bytes)
    const match = lib.entries.find((e) => e.profile.origin.model === driver.id && slotHash(driver, fromHex(e.profile.blocks.slot)) === hash)
    let label = 'Unsaved / modified'
    if (match) {
      const exact = toHex(bytes) === match.profile.blocks.slot
      const vib = !exact && differsOnlyInMask(bytes, fromHex(match.profile.blocks.slot), driver.hashMask('slot'))
      label = `"${match.profile.name}"${vib ? ' (vibration differs)' : ''}`
    }
    say(`\n  Slot ${id}${String(result.active) === id ? ' ★ active' : ''}: ${label}`)
    say(`    ${summary(driver, dec)}`)
    for (const n of dec.notes) say(`    · ${n}`)
    let shiftFit: string | null = null
    if (dec.usesShift && match) {
      const shiftEmpty = !!result.shift && driver.decode('shift', result.shift).remaps.length === 0
      shiftFit = !match.profile.blocks.shift ? 'unsaved' : match.profile.blocks.shift === shiftHex ? 'own' : shiftEmpty ? 'empty' : 'other'
      say(
        shiftFit === 'own'
          ? '    · Its own Shift layer is loaded'
          : shiftFit === 'empty'
            ? `    · ⚠ The Shift layer is empty (unloaded); load its own with: gscca load-shift "${match.profile.name}"`
          : shiftFit === 'other'
            ? `    · ⚠ A different Shift layer is loaded${shiftOwners[0] ? ` ("${shiftOwners[0].profile.name}")` : ''}; load its own with: gscca load-shift "${match.profile.name}"`
            : '    · ⚠ Its profile was saved without a Shift layer (save the slot again to keep it)'
      )
    }
    slotsJson.push({ slot: id, active: String(result.active) === id, match: match?.profile.name ?? null, remaps: dec.remaps, notes: dec.notes, usesShift: dec.usesShift, shiftFit, hash })
  }
  json.slots = slotsJson
  if (result.shift) {
    const dec = driver.decode('shift', result.shift)
    const users = result.slots.filter((x) => driver.decode(x.id, x.bytes).usesShift).map((x) => x.id)
    say(`\n  Shift layer: ${shiftOwners.length ? shiftOwners.map((e) => `"${e.profile.name}"`).join(', ') : dec.remaps.length ? 'not saved with any profile' : 'empty (unloaded)'} · ${users.length ? `used by slot ${users.join(', ')}` : 'no slot uses Shift'}`)
    say(`    ${summary(driver, dec)}`)
    json.shift = { owners: shiftOwners.map((e) => e.profile.name), usedBy: users, remaps: dec.remaps }
  }
  if (lib.errors.length) say(`\n(${lib.errors.length} library file(s) could not be read: ${lib.errors.map((e) => e.file).join(', ')})`)
  if (a.flags.json) console.log(JSON.stringify(json, null, 2))
}

function libraryDir(a: Args): Promise<string> {
  return requireLibraryDir(typeof a.flags.library === 'string' ? a.flags.library : undefined)
}

async function cmdLibrary(a: Args): Promise<void> {
  const [sub, ...rest] = a.positional
  if (!sub) {
    const { dir, source } = await resolveLibraryDir(typeof a.flags.library === 'string' ? a.flags.library : undefined)
    const { entries } = await listProfiles(dir).catch(() => ({ entries: [] }))
    console.log(`Profile library: ${dir} (${source === 'default' ? 'default' : source === 'setting' ? 'custom' : '--library'})`)
    console.log(`${entries.length} profile(s)`)
    return
  }
  if (sub === 'reset') {
    const s = await loadSettings()
    delete s.libraryDir
    await saveSettings(s)
    console.log(`Profile library reset to the default: ${profilesDir()}`)
    return
  }
  if (sub !== 'set' || !rest.length) usage('use "library", "library set <folder> [--copy]" or "library reset"')
  const target = await checkLibraryDir(rest.join(' '))
  const current = await resolveLibraryDir()
  if (a.flags.copy && current.dir.toLowerCase() !== target.toLowerCase()) {
    const from = await listProfiles(current.dir)
    let copied = 0
    let skipped = 0
    for (const e of from.entries) {
      try {
        await saveProfile(target, e.profile)
        copied++
      } catch {
        skipped++ // a profile with that name already exists there
      }
    }
    console.log(`Copied ${copied} profile(s) from ${current.dir}${skipped ? ` (${skipped} skipped: same name already in the new folder)` : ''}. The originals were kept.`)
  }
  const s = await loadSettings()
  s.libraryDir = target
  await saveSettings(s)
  console.log(`Profile library is now: ${target}`)
}

async function cmdSave(a: Args): Promise<void> {
  const [slot, ...nameParts] = a.positional
  const name = nameParts.join(' ').trim()
  if (!slot || !name) usage('save needs <slot> <name>')
  const dir = await libraryDir(a) // fail before touching the controller if the library is unavailable
  const found = await requireController()
  const { driver } = found
  const b = driver.listBlocks().find((x) => x.kind === 'slot' && x.id === slot)
  if (!b) usage(`slot must be 1-${driver.slotCount}`)

  const read = await withController(found, async (t) => {
    const info = await driver.getInfo(t)
    const bytes = await driver.readBlock(t, b.id)
    const dec = driver.decode(b.id, bytes)
    const shift = dec.usesShift ? await driver.readBlock(t, 'shift') : undefined
    return { info, bytes, dec, shift }
  }, packetLogger(a.flags))

  const now = new Date().toISOString()
  const profile: ProfileFile = {
    format: PROFILE_FORMAT,
    formatVersion: PROFILE_FORMAT_VERSION,
    name,
    game: typeof a.flags.game === 'string' ? a.flags.game : '',
    notes: typeof a.flags.notes === 'string' ? a.flags.notes : '',
    createdAt: now,
    updatedAt: now,
    origin: { model: driver.id, driverVersion: driver.driverVersion, firmware: read.info.firmware, dongleFirmware: read.info.dongleFirmware, sourceBlock: b.id },
    blocks: { slot: toHex(read.bytes), ...(read.shift ? { shift: toHex(read.shift) } : {}) },
    identityHash: slotHash(driver, read.bytes)
  }
  const saved = await saveProfile(dir, profile, { force: !!a.flags.force })
  console.log(`Saved slot ${b.id} as "${name}" → ${saved.file}`)
  console.log(`  ${summary(driver, read.dec)}`)
  if (read.shift) console.log('  This slot uses the Shift layer; the Shift block was stored with it.')
}

async function cmdDump(a: Args): Promise<void> {
  const found = await requireController()
  const { driver } = found
  const data = await withController(found, async (t) => {
    const info = await driver.getInfo(t)
    const activeSlot = await driver.getActiveSlot(t)
    const blocks: Record<string, string> = {}
    for (const b of driver.listBlocks()) {
      blocks[b.id] = toHex(await driver.readBlock(t, b.id))
      if (!a.flags.json) console.log(`  read ${b.label} (${b.size} bytes)`)
    }
    return { info, activeSlot, blocks }
  }, packetLogger(a.flags))
  const createdAt = new Date().toISOString()
  const file = join(dumpsDir(), `dump-${createdAt.replace(/[:.]/g, '-')}.json`)
  await fs.mkdir(dumpsDir(), { recursive: true })
  await writeJson(file, { createdAt, model: driver.id, vidpid: fmtVidPid(found.detection.device.vendorId, found.detection.device.productId), ...data })
  console.log(`Dump written: ${file}`)
}


// ---------- step 3: diff / load / restore / backups ----------

function printPlan(driver: Driver, p: WritePlan, src: WriteSource, showPackets: boolean): void {
  const before = driver.decode(p.slot, p.current)
  const after = driver.decode(p.slot, p.target)
  console.log(`${p.slot === 'shift' ? 'Shift layer' : `Slot ${p.slot}`} ← ${src.label}`)
  console.log(`  now:   ${summary(driver, before)}`)
  console.log(`  after: ${summary(driver, after)}`)
  for (const w of p.warnings) console.log(`  ⚠ ${w}`)
  if (!p.ranges.length) {
    console.log(`  Nothing to write: ${p.slot === 'shift' ? 'the Shift layer' : 'the slot'} already holds exactly these bytes.`)
    return
  }
  const bytes = p.ranges.reduce((n, r) => n + r.end - r.start, 0)
  const ranges = p.ranges.map((r) => `0x${r.start.toString(16)}-0x${(r.end - 1).toString(16)}`).join(', ')
  console.log(`  ${bytes} byte(s) in ${p.ranges.length} range(s) [${ranges}], ${p.packets.length} packet(s)`)
  if (showPackets) for (const pk of p.packets) console.log(`    >> ${pk.map((x) => x.toString(16).padStart(2, '0')).join(' ')}`)
}

async function profileEntry(dir: string, name: string) {
  const e = await findProfile(dir, name)
  if (!e) throw new Error(`No profile named "${name}" in ${dir}`)
  return e
}

async function profileSource(dir: string, name: string): Promise<WriteSource> {
  return sourceFromProfile((await profileEntry(dir, name)).profile)
}

function parseSlotArg(driver: Driver, slot: string | undefined, allowShift = false): string {
  const ok = (b: { kind: string; id: string }) => b.id === slot && (b.kind === 'slot' || (allowShift && b.kind === 'shift'))
  if (!slot || !driver.listBlocks().some(ok)) usage(`slot must be 1-${driver.slotCount}${allowShift ? ' or "shift"' : ''}`)
  return slot
}

async function cmdDiff(a: Args): Promise<void> {
  const slotArg = a.positional[a.positional.length - 1]
  const name = a.positional.slice(0, -1).join(' ')
  if (!name) usage('diff needs <name> <slot>')
  const dir = await libraryDir(a)
  const src = await profileSource(dir, name)
  const found = await requireController()
  const slot = parseSlotArg(found.driver, slotArg)
  printPlan(found.driver, await planWrite(found, slot, src, packetLogger(a.flags)), src, false)
  const prof = (await profileEntry(dir, name)).profile
  if (prof.blocks.shift) {
    const ss = sourceFromProfileShift(prof)
    console.log('\nIt also has its own Shift layer (loaded only with "load … --shift"):')
    printPlan(found.driver, await planWrite(found, 'shift', ss, packetLogger(a.flags)), ss, false)
  }
}

async function runWrite(a: Args, found: FoundController, slot: string, src: WriteSource, dir: string, reason: 'load' | 'restore'): Promise<boolean> {
  const { driver } = found
  const p = await planWrite(found, slot, src, packetLogger(a.flags))
  printPlan(driver, p, src, true)
  if (!p.ranges.length) return true
  if (a.flags['dry-run'] || !a.flags.yes) {
    console.log(`\nDry run: nothing was sent.${a.flags['dry-run'] ? '' : ' Add --yes to write.'}`)
    return false
  }
  console.log('\nWriting…')
  let lastPhase = ''
  const r = await writeSlot(found, slot, src, {
    reason,
    libraryDir: dir,
    allowUntested: !!a.flags['allow-untested'],
    log: packetLogger(a.flags),
    onProgress: (phase, done, total) => {
      if (phase !== lastPhase) console.log(`  ${phase}…`)
      lastPhase = phase
      if (phase === 'write' && done === total) console.log(`  wrote ${total} byte(s)`)
    }
  })
  if (!r.written) console.log('  Nothing to write (the slot changed to match in the meantime).')
  else console.log(`✔ ${slot === 'shift' ? 'The Shift layer' : `Slot ${slot}`} now holds ${src.label}; all ${r.plan.target.length} bytes verified by reading back.\n  Backup of the previous contents: ${r.backupFile}`)
  return true
}

async function cmdLoad(a: Args): Promise<void> {
  const slotArg = a.positional[a.positional.length - 1]
  const name = a.positional.slice(0, -1).join(' ')
  if (!name) usage('load needs <name> <slot>')
  const dir = await libraryDir(a)
  const prof = (await profileEntry(dir, name)).profile
  // Deliberate choice (SPEC "Shift layers"): a profile with its own Shift layer needs --shift or --no-shift.
  if (prof.blocks.shift && !a.flags.shift && !a.flags['no-shift'])
    usage(`"${prof.name}" was saved with its own Shift layer. Add --shift to load that layer too (it is shared by every slot that uses Shift), or --no-shift to load only the slot.`)
  const found = await requireController()
  const slot = parseSlotArg(found.driver, slotArg)
  const wrote = await runWrite(a, found, slot, sourceFromProfile(prof), dir, 'load')
  if (wrote && prof.blocks.shift && a.flags.shift) {
    console.log('')
    await runWrite(a, found, 'shift', sourceFromProfileShift(prof), dir, 'load')
  }
}

async function cmdLoadShift(a: Args): Promise<void> {
  const name = a.positional.join(' ')
  if (!name) usage('load-shift needs <name>')
  const dir = await libraryDir(a)
  const prof = (await profileEntry(dir, name)).profile
  const src = sourceFromProfileShift(prof)
  const found = await requireController()
  await runWrite(a, found, 'shift', src, dir, 'load')
}

/** Unload the Shift layer: write an empty one (every Shift remap off; stick/trigger feel kept). */
async function cmdUnloadShift(a: Args): Promise<void> {
  const dir = await libraryDir(a)
  const found = await requireController()
  await runWrite(a, found, 'shift', sourceEmptyShift(found.driver), dir, 'load')
}

async function cmdRestore(a: Args): Promise<void> {
  const dir = await libraryDir(a)
  const found = await requireController()
  const slot = parseSlotArg(found.driver, a.positional[0], true)
  const b = await restorableBackup(dir, slot)
  if (!b) throw new Error(`No backup to restore for slot ${slot} in ${dir}`)
  console.log(`Backup: ${b.file} (taken before loading ${b.backup.replacedWith})`)
  await runWrite(a, found, slot, sourceFromBackup(b.backup), dir, 'restore')
}

async function cmdBackups(a: Args): Promise<void> {
  const dir = await libraryDir(a)
  const list = await listBackups(dir, a.positional[0])
  if (!list.length) return console.log(`No backups in ${dir}`)
  for (const { file, backup } of list)
    console.log(`${backup.createdAt}  slot ${backup.slot}  before ${backup.reason === 'load' ? 'loading' : 'restoring'} ${backup.replacedWith}\n    ${file}`)
}

/** Device status from enumeration only (never opens the controller). */
async function cmdStatus(a: Args): Promise<void> {
  const s = await scan()
  const c = s.controllers.find((x) => x.detection.state === 'ready') ?? s.controllers[0]
  const status = !c ? (s.unsupported.length ? 'unsupported' : 'not_found') : c.detection.state === 'asleep' ? 'asleep' : 'ready'
  if (a.flags.json) console.log(JSON.stringify({ status, connectRunning: s.connectRunning }))
  else console.log(`${status}${s.connectRunning === 'yes' ? ' (GameSir Connect is running)' : ''}`)
}

async function cmdWaitAwake(a: Args): Promise<void> {
  const timeout = Number(a.flags.timeout ?? 300) * 1000
  const deadline = Date.now() + timeout
  let announced = false
  for (;;) {
    const s = await scan()
    if (s.controllers.some((c) => c.detection.state === 'ready')) return console.log('Controller is awake.')
    if (!announced) console.log(s.controllers.length ? 'Controller is asleep; waiting for it to wake…' : 'No controller or dongle found; waiting…')
    announced = true
    if (Date.now() > deadline) throw new ProtocolError('Timed out waiting for the controller to wake.', 'ASLEEP')
    await new Promise((r) => setTimeout(r, 1000))
  }
}

// ---------- verify (files only; safe while GameSir Connect is running) ----------

interface Dump {
  createdAt: string
  model: string
  blocks: Record<string, string>
}

async function latestDump(a: Args): Promise<{ file: string; dump: Dump }> {
  if (typeof a.flags.dump === 'string') return { file: a.flags.dump, dump: JSON.parse(await fs.readFile(a.flags.dump, 'utf8')) }
  const files = (await fs.readdir(dumpsDir()).catch(() => [] as string[])).filter((f) => /^dump-.*\.json$/.test(f)).sort()
  if (!files.length) throw new Error(`No dump found in ${dumpsDir()}. Run "gscca dump" first (with GameSir Connect closed).`)
  const file = join(dumpsDir(), files[files.length - 1])
  return { file, dump: JSON.parse(await fs.readFile(file, 'utf8')) }
}

/** Parse "[YYYY-MM-DD HH:MM:SS.mmm]" (local time) from a log line. */
function logTime(line: string): number | undefined {
  const m = /^\[(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{3})\]/.exec(line)
  if (!m) return undefined
  const [y, mo, d, h, mi, s, ms] = m.slice(1).map(Number)
  return new Date(y, mo - 1, d, h, mi, s, ms).getTime()
}

/**
 * Full blocks GameSir Connect read after `since`, keyed by our block id. Uses the "[debug]
 * ReadProfileComplete <hex>" lines (complete and correct); the preceding "[Recv]" line is only used
 * for its block index, whose low digits survive Connect's logging bug (PROTOCOL.md §8).
 */
function blocksFromLog(log: string, since: number): Map<string, { time: number; bytes: Uint8Array }> {
  const out = new Map<string, { time: number; bytes: Uint8Array }>()
  const idToken: Record<string, string> = { '1': '1', '2': '2', '3': '3', '4': '4', '5': 'shift', '20': 'light' }
  let pending: string | undefined
  for (const line of log.split(/\r?\n/)) {
    const recv = /\[Recv\] ReadProfileComplete ([0-9,]+)/.exec(line)
    if (recv) {
      pending = idToken[recv[1].split(',')[2]]
      continue
    }
    const full = /\[debug\] ReadProfileComplete ([0-9a-f,]+)\s*$/.exec(line)
    if (full && pending) {
      const t = logTime(line)
      if (t !== undefined && t >= since) out.set(pending, { time: t, bytes: new Uint8Array(full[1].split(',').map((x) => parseInt(x, 16))) })
      pending = undefined
    }
  }
  return out
}

function diffPaths(a: unknown, b: unknown, path = '', out: string[] = []): string[] {
  if (out.length >= 12) return out
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    if (a !== b) out.push(`${path || '(root)'}: ours=${JSON.stringify(a)} connect=${JSON.stringify(b)}`)
    return out
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) diffPaths((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? `${path}.${k}` : k, out)
  return out
}

async function cmdVerify(a: Args): Promise<void> {
  const { file, dump } = await latestDump(a)
  const since = new Date(dump.createdAt).getTime()
  const appData = process.env.APPDATA ?? ''
  const logFile = typeof a.flags.log === 'string' ? a.flags.log : join(appData, 'gamesir_connect', 'logs', 'main.log')
  const vuexFile = typeof a.flags.vuex === 'string' ? a.flags.vuex : join(appData, 'gamesir_connect', 'vuex.json')
  console.log(`Dump: ${file} (${dump.createdAt})`)
  let failures = 0
  const ok = (m: string) => console.log(`  ✔ ${m}`)
  const bad = (m: string) => {
    failures++
    console.log(`  ✘ ${m}`)
  }

  console.log(`\n1) Raw bytes vs main.log (full blocks GameSir Connect read after the dump)`)
  const logged = blocksFromLog(await fs.readFile(logFile, 'utf8'), since)
  if (!logged.size) bad('main.log has no block reads after the dump. Open GameSir Connect with the controller on, then run verify again.')
  for (const [id, hex] of Object.entries(dump.blocks)) {
    const l = logged.get(id)
    if (!l) {
      bad(`block ${id}: not read by GameSir Connect since the dump`)
      continue
    }
    const ours = fromHex(hex)
    const diff: number[] = []
    for (let i = 0; i < Math.max(ours.length, l.bytes.length); i++) if (ours[i] !== l.bytes[i]) diff.push(i)
    if (!diff.length) ok(`block ${id}: ${ours.length} bytes identical`)
    else bad(`block ${id}: ${diff.length} byte(s) differ (lengths ${ours.length}/${l.bytes.length}; first at 0x${diff[0].toString(16)})`)
  }

  console.log(`\n2) Decoded fields vs vuex.json _RawProfile`)
  const vuex = JSON.parse(await fs.readFile(vuexFile, 'utf8'))
  const devices: Record<string, unknown>[] = vuex?.state?.AppModel?.Devices ?? []
  const dev = devices.find((d) => d && typeof d === 'object' && 'profile1' in d)
  if (!dev) bad('vuex.json has no connected device. GameSir Connect must be open with the controller on.')
  else {
    const keyFor: Record<string, string> = { '1': 'profile1', '2': 'profile2', '3': 'profile3', '4': 'profile4', shift: 'profileShift' }
    for (const [id, key] of Object.entries(keyFor)) {
      const hex = dump.blocks[id]
      const theirs = (dev[key] as { _RawProfile?: unknown } | undefined)?._RawProfile
      if (!hex || !theirs) {
        bad(`${key}: missing in ${hex ? 'vuex.json' : 'dump'}`)
        continue
      }
      const diffs = diffPaths(decodeRaw(fromHex(hex, SLOT_SIZE)), theirs)
      if (!diffs.length) ok(`${key}: all fields identical`)
      else bad(`${key}: fields differ:\n      ${diffs.join('\n      ')}`)
    }
  }
  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
  if (failures) process.exitCode = 1
}

// ---------- selftest (offline) ----------

async function cmdSelftest(a: Args): Promise<void> {
  let failures = 0
  const check = (cond: boolean, msg: string) => {
    console.log(`  ${cond ? '✔' : '✘'} ${msg}`)
    if (!cond) failures++
  }
  const driver = cyclone2

  console.log('Guard (allowlist + bounds)')
  const refused = (p: number[]) => {
    try {
      driver.guard(p)
      return false
    } catch {
      return true
    }
  }
  check(!refused([0x0f, 0x04, 1, 0, 0, 58]), 'allows reading slot 1, first chunk')
  check(!refused([0x0f, 0x04, 0x20, 2, 0x44, 55]), 'allows reading the last Light chunk')
  check(refused([0x0f, 0x04, 1, 2, 0x7e, 43]), 'refuses a read past the end of a slot')
  check(!refused([0x0f, 0x03, 4, 0, 0xb3, 1, 9]), 'allows a bounded write to slot 4')
  check(refused([0x0f, 0x03, 4, 2, 0xa7, 2, 0, 0]), 'refuses a write past the end of a slot')
  check(!refused([0x0f, 0x03, 5, 0, 0x7b, 1, 106]), 'allows a bounded write to the Shift layer')
  check(refused([0x0f, 0x03, 5, 2, 0xa7, 2, 0, 0]), 'refuses a write past the end of the Shift layer')
  check(refused([0x0f, 0x03, 0x20, 0, 0, 1, 0]), 'refuses writes to Lighting')
  check(refused([0x0f, 0x03, 4, 0, 0, 3, 1]), 'refuses a write whose length byte lies about the payload')
  check(refused([0x0f, 0x03, 1, 0x03, 0x9e, 6]), 'refuses the device-ID write (0x03 at 0x39E)')
  check(refused([0x0f, 0xfc]), 'refuses enter-upgrade (0xFC)')
  check(refused([0x0f, 0x17, 0x55, 0x88]), 'refuses quick update (0x17)')
  check(refused([0x0f, 0xfd, 1]), 'refuses calibration (0xFD)')
  check(refused([0x0f, 0x07, 2]), 'refuses switch profile (0x07)')

  console.log('Write planning')
  const pk = driver.planWrite('4', 0x100, new Uint8Array(100).fill(7))
  check(pk.length === 2 && pk[0][5] === 58 && pk[1][5] === 42 && pk[1][3] * 256 + pk[1][4] === 0x13a, '100 bytes → 2 packets (58 + 42) at the right offsets')
  const cur = new Uint8Array(680)
  const tgt = new Uint8Array(680)
  tgt[0xb3] = 9
  tgt[0xb6] = 1
  tgt[0x152] = 2
  const rg = diffRanges(cur, tgt)
  check(rg.length === 2 && rg[0].start === 0xb3 && rg[0].end === 0xb7 && rg[1].start === 0x152, 'diff merges nearby changes and keeps distant ones separate')
  check(diffRanges(cur, cur).length === 0, 'identical blocks → nothing to write')

  console.log('Compatibility')
  const fakeFound = { driver, detection: { connection: 'dongle' as const, state: 'ready' as const, path: 'none', device: { vendorId: 0, productId: 0, release: 0, interface: 0 } } }
  const foreign: WriteSource = { label: 'profile "x"', model: 'T3Pro', bytes: new Uint8Array(680) }
  const short: WriteSource = { label: 'profile "y"', model: 'C2', bytes: new Uint8Array(100) }
  const rejects = async (f: () => Promise<unknown>) => f().then(() => false, (e) => e instanceof ProtocolError && e.code === 'REFUSED')
  check(await rejects(() => planWrite(fakeFound, '4', foreign)), 'refuses a profile from another model (before opening anything)')
  check(await rejects(() => planWrite(fakeFound, '4', short)), 'refuses a block of the wrong size')
  check(await rejects(() => planWrite(fakeFound, 'light', { ...short, bytes: new Uint8Array(635) })), 'refuses Lighting as a target')

  console.log('Detection')
  check(driver.detect({ vendorId: 0x3537, productId: 0x100b, usagePage: 0xfff0, release: 0x121, interface: 1, path: 'x' })?.state === 'ready', 'dongle 0x100B usage 0xFFF0 is ready')
  check(driver.detect({ vendorId: 0x3537, productId: 0x100b, usagePage: 0x1, release: 0x121, interface: 0 }) === null, 'other collections are ignored')
  const asleep = driver.detect({ vendorId: 0x3537, productId: 0x0575, usagePage: 0xfff0, release: 0x121, interface: 0 })
  check(asleep?.state === 'asleep' && asleep.enumeratedFirmware === '1.2.1', 'dongle 0x0575 is "asleep", firmware 1.2.1 from bcdDevice')

  console.log('Shift layer')
  const withShiftKey = new Uint8Array(SLOT_SIZE)
  withShiftKey[0xb2] = 1 // FL1 (L4) map_en
  withShiftKey[0xb3] = 231 // → Shift
  const ds = driver.decode('4', withShiftKey)
  check(ds.usesShift && ds.notes.some((n) => n.includes('hold L4')), 'a button mapped to Shift (231) means the slot uses the Shift layer')
  const swapped = new Uint8Array(SLOT_SIZE)
  swapped[0x29] = 1 // Fun_Data shift_en
  swapped[0x2a] = 1 // shift_value
  const dw = driver.decode('4', swapped)
  check(!dw.usesShift && dw.notes.includes('Left stick and D-pad swapped'), 'Fun_Data shift_en/shift_value is the stick/D-pad swap, not the Shift layer')
  // Unloading: an empty Shift layer clears every remap/turbo/toggle/macro and keeps everything else.
  const layer = new Uint8Array(SLOT_SIZE)
  for (let i = 0x226; i < 0x2a8; i++) layer[i] = (i * 7) & 0xff // stick/gyro settings: must survive
  layer[0x40 + 8 * 7 + 2] = 1; layer[0x40 + 8 * 7 + 3] = 106 // A → X
  layer[0x40 + 5 * 7] = 1 // RB turbo
  layer[0x40 + 9 * 7 + 6] = 1 // B toggle
  layer[0xb2] = 1; layer[0xb3] = 231 // L4 → Shift
  layer[0xb0 + 7] = 1 // L4 macro on
  layer[0x14f + 2] = 1; layer[0x14f + 3] = 99 // R4 → K
  layer[0x1ee] = 1; layer[0x1ee + 7] = 1; layer[0x1ee + 8] = 105 // LT turbo, LT → Z
  check(driver.decode('shift', layer).remaps.length >= 6, 'test Shift layer has remaps to clear')
  const emptied = driver.emptyShift!(layer)
  check(driver.decode('shift', emptied).remaps.length === 0, 'an empty Shift layer has no remaps, turbo, toggle or macros')
  check(emptied.subarray(0x226).every((v, i) => v === layer[0x226 + i]), '…and keeps the stick and gyro settings byte for byte')
  check(emptied[0xb2] === 1 && emptied[0xb3] === 17 && emptied[0x151] === 1 && emptied[0x152] === 18, '…with L4/R4 mapped to themselves (Connect\'s default)')
  check(driver.emptyShift!(emptied).every((v, i) => v === emptied[i]), '…and emptying it again changes nothing')
  const es = sourceEmptyShift(driver)
  check(es.onlyFor === 'shift', 'the empty-Shift source can only target the Shift layer')
  const noShift = { name: 'n', origin: { model: 'C2', firmware: '3.4.6' }, blocks: { slot: '00' } } as unknown as ProfileFile
  check((() => { try { sourceFromProfileShift(noShift); return false } catch (e) { return e instanceof ProtocolError && e.code === 'REFUSED' } })(), 'a profile without a Shift layer cannot be loaded as one')

  console.log('File names')
  check(sanitizeFileName('Elden Ring: PvP?') === 'Elden Ring_ PvP_', 'replaces Windows-illegal characters')
  check(sanitizeFileName('CON') === '_CON', 'avoids reserved device names')
  check(sanitizeFileName(' . ') === 'profile', 'never produces an empty name')

  const logFile = typeof a.flags.log === 'string' ? a.flags.log : join(process.env.APPDATA ?? '', 'gamesir_connect', 'logs', 'main.log')
  const log = await fs.readFile(logFile, 'utf8').catch(() => '')
  console.log(`Decoder on blocks logged by GameSir Connect (${log ? logFile : 'main.log not found, skipped'})`)
  if (log) {
    const blocks = blocksFromLog(log, 0)
    for (const id of ['1', '2', '3', '4', 'shift']) {
      const b = blocks.get(id)
      if (!b) continue
      check(b.bytes.length === SLOT_SIZE, `block ${id}: ${b.bytes.length} bytes`)
      const dec = driver.decode(id, b.bytes)
      console.log(`      ${summary(driver, dec)}`)
    }
    const s1 = blocks.get('1')
    if (s1) {
      const tweaked = new Uint8Array(s1.bytes)
      tweaked[0x20] ^= 0x7f
      check(slotHash(driver, tweaked) === slotHash(driver, s1.bytes), 'identity hash ignores vibration bytes 0x20-0x23')
      check(differsOnlyInMask(tweaked, s1.bytes, driver.hashMask('slot')), '…and reports "vibration differs"')
      tweaked[0xb3] ^= 0x01
      check(slotHash(driver, tweaked) !== slotHash(driver, s1.bytes), 'identity hash changes when a remap changes')
    }
  }
  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
  if (failures) process.exitCode = 1
}

// ---------- main ----------

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2))
  switch (a.cmd) {
    case 'list':
      return cmdList(a)
    case 'save':
      return cmdSave(a)
    case 'dump':
      return cmdDump(a)
    case 'verify':
      return cmdVerify(a)
    case 'selftest':
      return cmdSelftest(a)
    case 'library':
      return cmdLibrary(a)
    case 'diff':
      return cmdDiff(a)
    case 'load':
      return cmdLoad(a)
    case 'load-shift':
      return cmdLoadShift(a)
    case 'unload-shift':
      return cmdUnloadShift(a)
    case 'restore':
      return cmdRestore(a)
    case 'backups':
      return cmdBackups(a)
    case 'status':
      return cmdStatus(a)
    case 'wait-awake':
      return cmdWaitAwake(a)
    case 'help':
    case '--help':
    case '-h':
      return usage()
    default:
      usage(`unknown command "${a.cmd}"`)
  }
}

main().catch((e) => {
  console.error(`✘ ${(e as Error).message ?? e}`)
  if (process.argv.includes('--debug') && !(e instanceof ProtocolError)) console.error((e as Error).stack)
  process.exitCode = 1
})
