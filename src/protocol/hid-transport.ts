// node-hid request/response transport. Every packet passes the driver's guard before it is sent.
// Opened per operation and closed right after (see session.ts); never held open while idle.

import { HIDAsync } from 'node-hid'
import type { Transport } from './types'
import { ProtocolError } from './types'

const REPORT_LENGTH = 64

export type PacketLog = (dir: 'out' | 'in' | 'skip', bytes: ArrayLike<number>) => void

export class HidTransport implements Transport {
  private constructor(
    private dev: HIDAsync,
    private guard: (packet: number[]) => void,
    private log?: PacketLog
  ) {}

  static async open(path: string, guard: (packet: number[]) => void, log?: PacketLog): Promise<HidTransport> {
    let dev: HIDAsync
    try {
      dev = await HIDAsync.open(path)
    } catch (e) {
      throw new ProtocolError(`Could not open the controller's configuration interface: ${(e as Error).message}`, 'OPEN_FAILED')
    }
    const t = new HidTransport(dev, guard, log)
    await t.drain()
    return t
  }

  /** Discard reports already queued (gamepad state, unsolicited notifications). */
  private async drain(): Promise<void> {
    for (let i = 0; i < 100; i++) {
      const r = await this.dev.read(1)
      if (!r || r.length === 0) return
      this.log?.('skip', r)
    }
  }

  async send(packet: number[]): Promise<void> {
    this.guard(packet)
    const buf = new Array<number>(REPORT_LENGTH).fill(0)
    packet.forEach((b, i) => (buf[i] = b & 0xff))
    this.log?.('out', packet)
    await this.dev.write(buf)
  }

  async request(
    packet: number[],
    match: (reply: Buffer) => boolean,
    { timeoutMs = 250, retries = 10 }: { timeoutMs?: number; retries?: number } = {}
  ): Promise<Buffer> {
    for (let attempt = 0; attempt <= retries; attempt++) {
      await this.send(packet)
      const deadline = Date.now() + timeoutMs
      for (;;) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) break
        const r = await this.dev.read(remaining)
        if (!r || r.length === 0) break
        if (match(r)) {
          this.log?.('in', r)
          return r
        }
        this.log?.('skip', r)
      }
    }
    throw new ProtocolError('The controller did not answer (is it switched on and in range?)', 'TIMEOUT')
  }

  async close(): Promise<void> {
    try {
      await this.dev.close()
    } catch {
      // already closed or unplugged
    }
  }
}
