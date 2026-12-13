// Local data location for the app and the CLI (settings.json, dumps, default library).
// Override with GSCCA_HOME (used for tests). The library folder itself is user-chosen (settings.ts).

import { homedir } from 'node:os'
import { join } from 'node:path'

export const APP_DIR_NAME = 'gamesirconnectcompanionapp'

export function appDataDir(): string {
  if (process.env.GSCCA_HOME) return process.env.GSCCA_HOME
  const base = process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
  return join(base, APP_DIR_NAME)
}

export const profilesDir = (root = appDataDir()) => join(root, 'profiles')
/** Backups live inside the user's library folder, wherever that is (local, Google Drive, OneDrive…). */
export const backupsDirFor = (libraryDir: string) => join(libraryDir, 'backups')
export const dumpsDir = (root = appDataDir()) => join(root, 'dumps')
