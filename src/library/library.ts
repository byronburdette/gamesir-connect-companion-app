// Profile library on disk: profiles/<sanitized name>.json. The display name inside the file is the
// source of truth; the file name is only derived from it.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { validateProfile, type ProfileFile } from './profile'

export interface LibraryEntry {
  file: string
  profile: ProfileFile
}

export interface LibraryListing {
  entries: LibraryEntry[]
  errors: { file: string; error: string }[]
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** Windows-safe file base name for a display name. */
export function sanitizeFileName(name: string): string {
  let s = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
  if (!s) s = 'profile'
  if (RESERVED.test(s)) s = `_${s}`
  return s.slice(0, 100)
}

export async function listProfiles(dir: string): Promise<LibraryListing> {
  const out: LibraryListing = { entries: [], errors: [] }
  let files: string[]
  try {
    files = await fs.readdir(dir)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return out
    throw e
  }
  for (const f of files.filter((f) => f.toLowerCase().endsWith('.json')).sort()) {
    const file = join(dir, f)
    try {
      out.entries.push({ file, profile: validateProfile(JSON.parse(await fs.readFile(file, 'utf8'))) })
    } catch (e) {
      out.errors.push({ file, error: (e as Error).message })
    }
  }
  out.entries.sort((a, b) => a.profile.name.localeCompare(b.profile.name, undefined, { sensitivity: 'base' }))
  return out
}

export async function findProfile(dir: string, name: string): Promise<LibraryEntry | undefined> {
  const { entries } = await listProfiles(dir)
  const n = name.trim().toLowerCase()
  return entries.find((e) => e.profile.name.trim().toLowerCase() === n)
}

async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  const tmp = `${file}.tmp-${process.pid}`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file)
}

/**
 * Save a profile. If one with the same display name exists, it is replaced only with `force`
 * (keeping its file and createdAt); otherwise a new, non-colliding file name is chosen.
 */
export async function saveProfile(dir: string, profile: ProfileFile, { force = false } = {}): Promise<LibraryEntry> {
  await fs.mkdir(dir, { recursive: true })
  const existing = await findProfile(dir, profile.name)
  if (existing) {
    if (!force) throw new Error(`A profile named "${existing.profile.name}" already exists (use --force to replace it)`)
    const merged = { ...profile, createdAt: existing.profile.createdAt }
    await writeJsonAtomic(existing.file, merged)
    return { file: existing.file, profile: merged }
  }
  const base = sanitizeFileName(profile.name)
  for (let i = 1; ; i++) {
    const file = join(dir, `${i === 1 ? base : `${base} (${i})`}.json`)
    try {
      await fs.access(file)
    } catch {
      await writeJsonAtomic(file, profile)
      return { file, profile }
    }
  }
}

export async function writeJson(file: string, data: unknown): Promise<void> {
  await writeJsonAtomic(file, data)
}
