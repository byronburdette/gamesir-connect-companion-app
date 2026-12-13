// Per-machine settings (kept in local app data, never in the library folder), shared by app and CLI.
// The library folder is just a folder the user points at: local, or synced by any cloud client.
// Nothing here is specific to a provider. It holds the profiles and a backups/ subfolder.

import { promises as fs } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { appDataDir, profilesDir } from './paths'

export interface Settings {
  /** Absolute path of the profile library folder. Unset = default (<app data>/profiles). */
  libraryDir?: string
  /** App theme; 'system' follows the Windows light/dark setting. */
  theme?: 'system' | 'light' | 'dark'
  /** App only: swap in the active slot's own Shift layer when the slot changes (off by default). */
  autoShiftSwap?: boolean
}

const settingsFile = () => join(appDataDir(), 'settings.json')

export async function loadSettings(): Promise<Settings> {
  try {
    // Strip a UTF-8 BOM (Notepad and PowerShell 5 add one).
    return JSON.parse((await fs.readFile(settingsFile(), 'utf8')).replace(/^\uFEFF/, '')) as Settings
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw new Error(`Could not read ${settingsFile()}: ${(e as Error).message}`)
  }
}

export async function saveSettings(s: Settings): Promise<void> {
  await fs.mkdir(appDataDir(), { recursive: true })
  const file = settingsFile()
  const tmp = `${file}.tmp-${process.pid}`
  await fs.writeFile(tmp, JSON.stringify(s, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file)
}

/** The library folder in effect: an explicit override, else the saved setting, else the default. */
export async function resolveLibraryDir(override?: string): Promise<{ dir: string; source: 'override' | 'setting' | 'default' }> {
  if (override) return { dir: resolve(override), source: 'override' }
  const s = await loadSettings()
  if (s.libraryDir) return { dir: s.libraryDir, source: 'setting' }
  return { dir: profilesDir(), source: 'default' }
}

/**
 * Check that a folder can hold the library: it is created if missing (its parent must exist, so a
 * disconnected drive isn't silently replaced by a new local folder) and must be writable.
 */
export async function checkLibraryDir(dir: string): Promise<string> {
  if (!isAbsolute(dir)) throw new Error(`Use a full path (got "${dir}")`)
  const abs = resolve(dir)
  const parent = resolve(abs, '..')
  try {
    await fs.access(parent)
  } catch {
    throw new Error(`The folder's parent doesn't exist: ${parent} (is the drive connected?)`)
  }
  await fs.mkdir(abs, { recursive: true })
  const probe = join(abs, `.gscca-write-test-${process.pid}`)
  try {
    await fs.writeFile(probe, 'ok')
    await fs.unlink(probe)
  } catch (e) {
    throw new Error(`Can't write to ${abs}: ${(e as Error).message}`)
  }
  return abs
}

/**
 * Library folder for reading/writing profiles. If a configured folder is missing (e.g. Google Drive
 * not running), fail loudly instead of falling back to the local default.
 */
export async function requireLibraryDir(override?: string): Promise<string> {
  const { dir, source } = await resolveLibraryDir(override)
  if (source === 'default') return dir
  try {
    const st = await fs.stat(dir)
    if (!st.isDirectory()) throw new Error('not a folder')
  } catch {
    throw new Error(`The profile library folder isn't available: ${dir}${source === 'setting' ? ' (change it with "gscca library set <folder>")' : ''}`)
  }
  return dir
}
