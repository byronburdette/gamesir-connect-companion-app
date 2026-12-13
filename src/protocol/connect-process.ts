// Detects GameSir Connect. While it runs, this app must not open any device (SPEC.md).
// Connect is single-instance and quits when its window closes (no tray), so the process check is enough.

import { execFile } from 'node:child_process'

export const CONNECT_PROCESS = 'GameSir Connect.exe'

/** 'yes' | 'no' | 'unknown' (if the check itself failed; callers must treat that as "don't open"). */
export function gameSirConnectStatus(): Promise<'yes' | 'no' | 'unknown'> {
  if (process.platform !== 'win32') return Promise.resolve('no')
  return new Promise((resolve) => {
    execFile(
      'tasklist',
      ['/FI', `IMAGENAME eq ${CONNECT_PROCESS}`, '/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 10_000 },
      (err, stdout) => {
        if (err) return resolve('unknown')
        resolve(stdout.toLowerCase().includes(`"${CONNECT_PROCESS.toLowerCase()}"`) ? 'yes' : 'no')
      }
    )
  })
}
