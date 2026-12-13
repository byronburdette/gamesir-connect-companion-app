// Profile file format (one JSON file per profile) and the identity hash used to match slots.

import { createHash } from 'node:crypto'
import type { ByteRange, Driver } from '../protocol/types'

export const PROFILE_FORMAT = 'gscca-profile'
export const PROFILE_FORMAT_VERSION = 1

export interface ProfileOrigin {
  model: string
  driverVersion: string
  firmware: string
  dongleFirmware?: string
  /** Block it was saved from, e.g. "2". */
  sourceBlock: string
}

export interface ProfileFile {
  format: typeof PROFILE_FORMAT
  formatVersion: number
  name: string
  game: string
  notes: string
  createdAt: string
  updatedAt: string
  origin: ProfileOrigin
  /** Raw blocks as lowercase hex. `shift` is present only when the slot uses the Shift layer. */
  blocks: { slot: string; shift?: string }
  /** sha256 of the slot block with the driver's hashMask ranges zeroed, prefixed by the model id. */
  identityHash: string
}

export const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex')

export function fromHex(hex: string, expectedSize?: number): Uint8Array {
  if (!/^([0-9a-f]{2})*$/i.test(hex)) throw new Error('Block data is not valid hex')
  const b = new Uint8Array(Buffer.from(hex, 'hex'))
  if (expectedSize !== undefined && b.length !== expectedSize) throw new Error(`Block is ${b.length} bytes, expected ${expectedSize}`)
  return b
}

export function identityHash(modelId: string, bytes: Uint8Array, mask: ByteRange[]): string {
  const copy = new Uint8Array(bytes)
  for (const [start, end] of mask) copy.fill(0, start, end)
  return `${modelId}:` + createHash('sha256').update(copy).digest('hex')
}

/** True when two blocks differ only inside the mask (e.g. vibration strength). */
export function differsOnlyInMask(a: Uint8Array, b: Uint8Array, mask: ByteRange[]): boolean {
  if (a.length !== b.length) return false
  let differs = false
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue
    if (!mask.some(([s, e]) => i >= s && i < e)) return false
    differs = true
  }
  return differs
}

export function slotHash(driver: Driver, bytes: Uint8Array): string {
  return identityHash(driver.id, bytes, driver.hashMask('slot'))
}

/** Validate a parsed file; throws with a readable message. */
export function validateProfile(p: unknown): ProfileFile {
  const o = p as Partial<ProfileFile>
  if (!o || o.format !== PROFILE_FORMAT) throw new Error('Not a profile file')
  if (typeof o.formatVersion !== 'number' || o.formatVersion > PROFILE_FORMAT_VERSION)
    throw new Error(`Unsupported profile format version ${o.formatVersion}`)
  if (typeof o.name !== 'string' || !o.name.trim()) throw new Error('Profile has no name')
  if (!o.origin || typeof o.origin.model !== 'string') throw new Error('Profile has no origin model')
  if (!o.blocks || typeof o.blocks.slot !== 'string') throw new Error('Profile has no slot data')
  fromHex(o.blocks.slot)
  if (o.blocks.shift !== undefined) fromHex(o.blocks.shift)
  return { game: '', notes: '', ...o } as ProfileFile
}
