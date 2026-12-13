// Device discovery (enumeration only, never opens) and short-lived sessions (open → operate → close).

import { devicesAsync } from 'node-hid'
import { gameSirConnectStatus } from './connect-process'
import { cyclone2 } from './drivers/cyclone2'
import { HidTransport, type PacketLog } from './hid-transport'
import type { Detection, Driver, Transport } from './types'
import { ProtocolError } from './types'

export const DRIVERS: Driver[] = [cyclone2]

/** Vendor IDs whose unknown devices are reported as "Unsupported model" rather than ignored. */
const KNOWN_VENDORS = new Set([0x3537])

export interface FoundController {
  driver: Driver
  detection: Detection
}

export interface ScanResult {
  connectRunning: 'yes' | 'no' | 'unknown'
  controllers: FoundController[]
  unsupported: { vendorId: number; productId: number; product?: string }[]
}

export function getDriver(id: string): Driver | undefined {
  return DRIVERS.find((d) => d.id === id)
}

/** Enumerate HID devices and match them to drivers. Safe while GameSir Connect is running. */
export async function scan(): Promise<ScanResult> {
  const [connectRunning, all] = await Promise.all([gameSirConnectStatus(), devicesAsync()])
  const controllers: FoundController[] = []
  const claimed = new Set<string>()
  for (const dev of all) {
    for (const driver of DRIVERS) {
      const detection = driver.detect(dev)
      if (!detection) continue
      controllers.push({ driver, detection })
      claimed.add(`${dev.vendorId}:${dev.productId}`)
      break
    }
  }
  const unsupported = new Map<string, ScanResult['unsupported'][number]>()
  for (const dev of all) {
    const key = `${dev.vendorId}:${dev.productId}`
    if (!KNOWN_VENDORS.has(dev.vendorId) || claimed.has(key) || unsupported.has(key)) continue
    unsupported.set(key, { vendorId: dev.vendorId, productId: dev.productId, product: dev.product })
  }
  return { connectRunning, controllers, unsupported: [...unsupported.values()] }
}

/**
 * Open the controller, run `fn`, and always close it again. Refuses while GameSir Connect is
 * running (or if that can't be checked) and when the controller is asleep.
 */
export interface SessionOptions {
  /** Send the driver's prepare packet (C2: heartbeat) after opening. Default true. */
  prepare?: boolean
}

export async function withController<T>(found: FoundController, fn: (t: Transport) => Promise<T>, log?: PacketLog, opts: SessionOptions = {}): Promise<T> {
  const status = await gameSirConnectStatus()
  if (status !== 'no') {
    throw new ProtocolError(
      status === 'yes'
        ? 'GameSir Connect is running. Close it to continue (both apps cannot use the dongle at once).'
        : "Couldn't check whether GameSir Connect is running, so the controller wasn't opened.",
      'CONNECT_RUNNING'
    )
  }
  const { detection, driver } = found
  if (detection.state === 'asleep' || !detection.path) {
    throw new ProtocolError('The dongle is plugged in but the controller is off, asleep or not paired. Switch it on.', 'ASLEEP')
  }
  const t = await HidTransport.open(detection.path, driver.guard, log)
  try {
    if (opts.prepare !== false) await driver.prepare?.(t)
    return await fn(t)
  } finally {
    await t.close()
  }
}
