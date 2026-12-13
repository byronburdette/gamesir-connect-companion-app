// Shared data location for the app and the CLI. Override with GSCCA_HOME (used for tests).

import { homedir } from 'node:os'
import { join } from 'node:path'

export const APP_DIR_NAME = 'gamesirconnectcompanionapp'

export function appDataDir(): string {
  if (process.env.GSCCA_HOME) return process.env.GSCCA_HOME
  const base = process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
  return join(base, APP_DIR_NAME)
}

export const profilesDir = (root = appDataDir()) => join(root, 'profiles')
export const backupsDir = (root = appDataDir()) => join(root, 'backups')
export const dumpsDir = (root = appDataDir()) => join(root, 'dumps')
