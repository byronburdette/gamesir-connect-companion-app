// Driver interface shared by every controller model. No Electron imports anywhere in src/protocol.

/** What HID enumeration reports for one interface/collection (a subset of node-hid's Device). */
export interface HidDeviceInfo {
  vendorId: number
  productId: number
  path?: string
  product?: string
  release: number
  interface: number
  usagePage?: number
  usage?: number
}

export type ConnectionType = 'dongle' | 'wired'

/** Result of matching an enumerated device against a driver, without opening anything. */
export interface Detection {
  connection: ConnectionType
  /**
   * 'ready'  : the configuration interface is present and can be opened.
   * 'asleep' : the device is present but the controller is off, asleep or not paired
   *            (e.g. the C2 dongle in its idle identity). Nothing can be read.
   */
  state: 'ready' | 'asleep'
  /** HID path of the configuration interface, when state is 'ready'. */
  path?: string
  /** Firmware version known from enumeration alone (e.g. the dongle's bcdDevice), if any. */
  enumeratedFirmware?: string
  device: HidDeviceInfo
}

export type BlockKind = 'slot' | 'shift' | 'light'

export interface BlockInfo {
  /** Stable id used in files and the CLI: "1".."4", "shift", "light". */
  id: string
  kind: BlockKind
  /** Protocol index sent to the device. */
  index: number
  size: number
  label: string
  /** Whether the app may ever write this block (subject to driver.tested and the write gate). */
  writable: boolean
}

export interface DeviceInfo {
  firmware: string
  dongleFirmware?: string
}

export interface Capabilities {
  backButtons: boolean
  gyro: boolean
  shiftLayer: boolean
  lighting: boolean
  macros: boolean
  triggerRemap: boolean
}

/** One remapped input, in internal codes (display names come from driver.buttonNames). */
export interface Remap {
  from: string
  to: string[]
  disabled?: boolean
  turbo?: boolean
  toggle?: boolean
  macroSteps?: number
}

export interface DecodedBlock {
  name: string
  remaps: Remap[]
  /** Short human notes, e.g. "Shift layer on (hold R4)", "ABXY swapped". */
  notes: string[]
  /** Whether this slot relies on the global Shift block. */
  usesShift: boolean
  /** Model-specific raw structure (for verification against the official app). */
  raw?: unknown
}

/** Byte ranges skipped when computing the identity hash, [start, endExclusive). */
export type ByteRange = [number, number]

/** A minimal request/response channel to one opened HID interface. */
export interface Transport {
  /** Send a packet and wait for the first reply accepted by `match`. Retries per the driver's policy. */
  request(packet: number[], match: (reply: Buffer) => boolean, opts?: { timeoutMs?: number; retries?: number }): Promise<Buffer>
  /** Send a packet without waiting for a reply. */
  send(packet: number[]): Promise<void>
  close(): Promise<void>
}

export interface Driver {
  /** Stable model id stored in profile files, e.g. "C2". */
  id: string
  name: string
  driverVersion: string
  /** Writes have been proven on real hardware. Untested drivers are read-only unless explicitly unlocked. */
  tested: boolean
  slotCount: number
  capabilities: Capabilities
  /** Internal code → display name, e.g. CRO → A, FL1 → L4. */
  buttonNames: Record<string, string>

  detect(device: HidDeviceInfo): Detection | null
  listBlocks(): BlockInfo[]
  /** Commands this model's transport may send. The transport refuses everything else. */
  guard(packet: number[]): void

  /** Optional handshake right after opening (e.g. the C2 heartbeat GameSir Connect sends). */
  prepare?(t: Transport): Promise<void>
  getInfo(t: Transport): Promise<DeviceInfo>
  getActiveSlot(t: Transport): Promise<number>
  readBlock(t: Transport, blockId: string, onProgress?: (done: number, total: number) => void): Promise<Uint8Array>
  /** The exact packets writeRange would send (pure; used for dry runs). Each passes `guard`. */
  planWrite(blockId: string, offset: number, bytes: Uint8Array): number[][]
  writeRange(t: Transport, blockId: string, offset: number, bytes: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<void>
  decode(blockId: string, bytes: Uint8Array): DecodedBlock
  /**
   * An empty Shift layer, made from the current Shift block (pure): every remap, turbo, toggle and
   * macro switched off, every other byte (stick and trigger feel, etc.) kept. Optional per model.
   */
  emptyShift?(current: Uint8Array): Uint8Array
  /** Ranges excluded from the identity hash for a block kind (bytes the controller changes by itself). */
  hashMask(kind: BlockKind): ByteRange[]
}

export class ProtocolError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'CONNECT_RUNNING'
      | 'NOT_FOUND'
      | 'ASLEEP'
      | 'UNSUPPORTED'
      | 'TIMEOUT'
      | 'BUSY'
      | 'BAD_REPLY'
      | 'REFUSED'
      | 'OPEN_FAILED'
      | 'NOT_IMPLEMENTED'
  ) {
    super(message)
    this.name = 'ProtocolError'
  }
}
