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

const DEFAULT_CONNECT_PATHS = [
  'C:\\Program Files (x86)\\GameSir Connect\\GameSir Connect.exe',
  'C:\\Program Files\\GameSir Connect\\GameSir Connect.exe'
]
const UNINSTALL_KEYS = [
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
]

/**
 * Where GameSir Connect is installed: the usual folder, else its uninstall record's icon path.
 * Read-only: this only looks; launching is up to the caller.
 */
export async function findGameSirConnect(): Promise<string | undefined> {
  if (process.platform !== 'win32') return undefined
  const { existsSync } = await import('node:fs')
  for (const p of DEFAULT_CONNECT_PATHS) if (existsSync(p)) return p
  for (const key of UNINSTALL_KEYS) {
    const out = await new Promise<string>((resolve) =>
      execFile('reg', ['query', key, '/s', '/v', 'DisplayIcon'], { windowsHide: true, timeout: 10_000 }, (_e, stdout) => resolve(stdout ?? ''))
    )
    for (const line of out.split(/\r?\n/)) {
      const m = /REG_\w+\s+"?(.+?\\GameSir Connect\.exe)"?(,\d+)?\s*$/i.exec(line)
      if (m && existsSync(m[1])) return m[1]
    }
  }
  return undefined
}
