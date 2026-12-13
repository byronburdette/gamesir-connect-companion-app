// GameSir Cyclone 2 driver. Protocol: PROTOCOL.md.

import type { BlockInfo, BlockKind, ByteRange, Detection, DeviceInfo, Driver, HidDeviceInfo, Transport } from '../../types'
import { ProtocolError } from '../../types'
import { BUTTON_NAMES } from './keycodes'
import { LIGHT_SIZE, MOTOR_RANGE, SLOT_SIZE, decodeSlot } from './decode'

const VID = 0x3537
const CONFIG_USAGE_PAGE = 0xfff0

/** PIDs where the configuration interface is available (controller connected). */
const CONFIG_PIDS: Record<number, 'dongle' | 'wired'> = {
  0x100b: 'dongle',
  0x102a: 'dongle',
  0x101d: 'wired',
  0x1053: 'wired'
}
/** Dongle identity while the controller is off, asleep or unpaired (seen in logs; PROTOCOL.md §2). */
const ASLEEP_PIDS: Record<number, 'dongle'> = { 0x0575: 'dongle' }

const REPORT_OUT = 0x0f
const REPORT_IN = 0x10
const CHUNK = 58

const CMD = {
  WRITE: 0x03,
  READ: 0x04,
  READ_ACK: 0x05,
  ACK: 0x06,
  READ_FW: 0x09,
  READ_FW_ACK: 0x0a,
  READ_CURRENT: 0x0b,
  READ_CURRENT_ACK: 0x0c,
  HEARTBEAT: 0xf2
} as const

const BLOCKS: BlockInfo[] = [
  { id: '1', kind: 'slot', index: 1, size: SLOT_SIZE, label: 'Slot 1', writable: true },
  { id: '2', kind: 'slot', index: 2, size: SLOT_SIZE, label: 'Slot 2', writable: true },
  { id: '3', kind: 'slot', index: 3, size: SLOT_SIZE, label: 'Slot 3', writable: true },
  { id: '4', kind: 'slot', index: 4, size: SLOT_SIZE, label: 'Slot 4', writable: true },
  { id: 'shift', kind: 'shift', index: 5, size: SLOT_SIZE, label: 'Shift layer', writable: false },
  { id: 'light', kind: 'light', index: 0x20, size: LIGHT_SIZE, label: 'Lighting', writable: false }
]
const BLOCK_BY_INDEX = new Map(BLOCKS.map((b) => [b.index, b]))

function block(id: string): BlockInfo {
  const b = BLOCKS.find((x) => x.id === id)
  if (!b) throw new ProtocolError(`Unknown C2 block "${id}"`, 'REFUSED')
  return b
}

/** bcdDevice 0x0121 → "1.2.1" */
function bcdToVersion(bcd: number): string {
  const s = bcd.toString(16)
  return s.split('').join('.')
}

/** Connect's version format: ASCII digits, whitespace/NULs dropped, joined with dots ("346" → "3.4.6"). */
function asciiVersion(bytes: Buffer): string {
  return bytes.toString('latin1').replace(/[\s\0]/g, '').split('').join('.')
}

/**
 * Allowlist of what may be sent to a C2 (PROTOCOL.md §3). Step 2 is read-only, so WRITE (0x03) is
 * refused outright here; step 3 enables it with index and bounds checks.
 */
function guard(p: number[]): void {
  const refuse = (why: string) => {
    throw new ProtocolError(`Refused to send [${p.slice(0, 6).map((x) => x.toString(16).padStart(2, '0')).join(' ')}]: ${why}`, 'REFUSED')
  }
  if (p.length < 2 || p.length > 64) refuse('bad length')
  if (p[0] !== REPORT_OUT) refuse('wrong report id')
  switch (p[1]) {
    case CMD.READ: {
      const b = BLOCK_BY_INDEX.get(p[2])
      if (!b) refuse('unknown block index')
      const off = p[3] * 256 + p[4]
      const len = p[5]
      if (len < 1 || len > CHUNK || off + len > b!.size) refuse('read out of block bounds')
      return
    }
    case CMD.READ_FW:
    case CMD.READ_CURRENT:
      if (p.slice(2).some((x) => x !== 0)) refuse('unexpected arguments')
      return
    case CMD.HEARTBEAT:
      if (p[2] !== 0 || p.slice(3).some((x) => x !== 0)) refuse('unexpected arguments')
      return
    default:
      refuse('command not on the allowlist')
  }
}

const isReply = (r: Buffer, cmd: number) => r.length >= 2 && r[0] === REPORT_IN && r[1] === cmd

export const cyclone2: Driver = {
  id: 'C2',
  name: 'GameSir Cyclone 2',
  driverVersion: '1',
  tested: false, // becomes true once step 3 proves writes on real hardware
  slotCount: 4,
  capabilities: { backButtons: true, gyro: true, shiftLayer: true, lighting: true, macros: true, triggerRemap: true },
  buttonNames: BUTTON_NAMES,

  detect(d: HidDeviceInfo): Detection | null {
    if (d.vendorId !== VID || d.usagePage !== CONFIG_USAGE_PAGE) return null
    const config = CONFIG_PIDS[d.productId]
    if (config) return { connection: config, state: 'ready', path: d.path, device: d }
    const asleep = ASLEEP_PIDS[d.productId]
    if (asleep) return { connection: asleep, state: 'asleep', enumeratedFirmware: bcdToVersion(d.release), device: d }
    return null
  },

  listBlocks: () => BLOCKS.map((b) => ({ ...b })),

  guard,

  async prepare(t: Transport): Promise<void> {
    await t.send([REPORT_OUT, CMD.HEARTBEAT, 0x00])
  },

  async getInfo(t: Transport): Promise<DeviceInfo> {
    const r = await t.request([REPORT_OUT, CMD.READ_FW], (x) => isReply(x, CMD.READ_FW_ACK))
    const firmware = asciiVersion(r.subarray(4, 9))
    const dongle = asciiVersion(r.subarray(12, 17))
    return { firmware, dongleFirmware: dongle || undefined }
  },

  async getActiveSlot(t: Transport): Promise<number> {
    const r = await t.request([REPORT_OUT, CMD.READ_CURRENT], (x) => isReply(x, CMD.READ_CURRENT_ACK))
    return r[2] === 0 ? 1 : r[2] // 5 = Shift layer active
  },

  async readBlock(t: Transport, blockId: string, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
    const b = block(blockId)
    const out = new Uint8Array(b.size)
    for (let off = 0; off < b.size; off += CHUNK) {
      const len = Math.min(CHUNK, b.size - off)
      const hi = off >> 8
      const lo = off & 0xff
      const r = await t.request([REPORT_OUT, CMD.READ, b.index, hi, lo, len], (x) =>
        isReply(x, CMD.READ_ACK) && x[2] === b.index && x[3] === hi && x[4] === lo && x[5] === len
      )
      if (r.length < 6 + len) throw new ProtocolError(`Short read reply at ${b.id}+${off}`, 'BAD_REPLY')
      out.set(r.subarray(6, 6 + len), off)
      onProgress?.(off + len, b.size)
    }
    return out
  },

  async writeRange(): Promise<void> {
    throw new ProtocolError('Writing is not implemented until PLAN.md step 3', 'NOT_IMPLEMENTED')
  },

  decode(blockId: string, bytes: Uint8Array) {
    const b = block(blockId)
    if (b.kind === 'light') return { name: '', remaps: [], notes: ['Lighting block (not decoded)'], usesShift: false }
    return decodeSlot(bytes)
  },

  hashMask(kind: BlockKind): ByteRange[] {
    return kind === 'slot' ? [MOTOR_RANGE] : []
  }
}
