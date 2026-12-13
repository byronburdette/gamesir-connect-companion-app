import { useEffect, useState } from 'react'
import type { AppState, WriteProgress } from '../../../shared/api'

export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null)
  useEffect(() => {
    let alive = true
    window.gscca.getState().then((s) => alive && setState(s))
    const off = window.gscca.onState((s) => setState({ ...s }))
    return () => {
      alive = false
      off()
    }
  }, [])
  return state
}

export function useProgress(): WriteProgress | null {
  const [p, setP] = useState<WriteProgress | null>(null)
  useEffect(() => window.gscca.onProgress(setP), [])
  return p
}

/** What the UI may do right now, with a reason when it can't. */
export function capabilities(s: AppState) {
  const d = s.device
  let deviceBlock: string | null = null
  if (s.connectRunning === 'yes') deviceBlock = 'GameSir Connect is running. Close it to use the controller.'
  else if (s.connectRunning === 'unknown') deviceBlock = "Couldn't check whether GameSir Connect is running."
  else if (d.status === 'asleep') deviceBlock = 'The controller is off or asleep. Press a button to wake it.'
  else if (d.status === 'loading') deviceBlock = 'Looking for the controller…'
  else if (d.status !== 'ready') deviceBlock = 'No controller connected.'
  else if (s.slotsStale) deviceBlock = 'Slot data is out of date. Refresh first.'
  if (!deviceBlock && s.busy) deviceBlock = 'Busy…'
  let writeBlock = deviceBlock
  if (!writeBlock && !d.tested) writeBlock = 'Writing to this model is not proven on hardware yet (read-only).'
  if (!writeBlock && !s.library.available) writeBlock = 'The library folder is unavailable, so no backup can be made.'
  return { canRead: !deviceBlock, canWrite: !writeBlock, deviceBlock, writeBlock }
}

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
