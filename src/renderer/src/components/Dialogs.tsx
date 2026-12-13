import { AlertTriangle, ArrowDown, CheckCircle2, FolderOpen, Loader2, Monitor, Moon, Sun, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AppState, PlanView, ProfileView, SlotView, ThemeSetting, WriteOutcome, WriteSourceRef } from '../../../shared/api'
import { cn } from '@/lib/utils'
import { useProgress } from '@/lib/state'
import { RemapList } from './Remaps'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Checkbox, Input, Label, Textarea } from './ui/input'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Label>{label}</Label>
      {children}
    </div>
  )
}

function ErrorBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2 rounded-md border border-danger/30 bg-danger/10 p-2 text-xs text-danger">
      <XCircle className="mt-px size-3.5 shrink-0" />
      <div>{children}</div>
    </div>
  )
}

// ---------- Save as ----------

export function SaveDialog({ slot, onClose, onSaved }: { slot: SlotView | null; onClose: () => void; onSaved: (name: string) => void }) {
  const [name, setName] = useState('')
  const [game, setGame] = useState('')
  const [notes, setNotes] = useState('')
  const [replace, setReplace] = useState(false)
  const [error, setError] = useState<{ msg: string; exists: boolean } | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!slot) return
    setName(slot.match?.name ?? '')
    setGame('')
    setNotes('')
    setReplace(false)
    setError(null)
  }, [slot])

  const save = async () => {
    if (!slot) return
    setSaving(true)
    const r = await window.gscca.saveSlot({ slot: slot.id, name, game, notes, replace })
    setSaving(false)
    if (r.ok) {
      onSaved(r.value.name)
      onClose()
    } else setError({ msg: r.error, exists: /already exists/.test(r.error) })
  }

  return (
    <Dialog open={!!slot} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save {slot?.label} to the library</DialogTitle>
          <DialogDescription>Reads the slot from the controller and saves it as a named profile.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Field label="Name">
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Elden Ring – dodge on L4" />
          </Field>
          <Field label="Game (optional)">
            <Input value={game} onChange={(e) => setGame(e.target.value)} />
          </Field>
          <Field label="Notes (optional)">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {error && (
            <ErrorBox>
              {error.msg.replace(' (use --force to replace it)', '')}
              {error.exists && (
                <label className="mt-1.5 flex items-center gap-2 text-foreground">
                  <Checkbox checked={replace} onCheckedChange={(v) => setReplace(v === true)} /> Replace the existing profile
                </label>
              )}
            </ErrorBox>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || saving}>
              {saving && <Loader2 className="animate-spin" />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Load / restore ----------

export interface WriteRequest {
  slot: string
  slotLabel: string
  source: WriteSourceRef
}

export function WriteDialog({ req, names, onClose }: { req: WriteRequest | null; names: Record<string, string>; onClose: () => void }) {
  const [plan, setPlan] = useState<PlanView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [phase, setPhase] = useState<'planning' | 'review' | 'writing' | 'done'>('planning')
  const [outcome, setOutcome] = useState<WriteOutcome | null>(null)
  const progress = useProgress()

  useEffect(() => {
    if (!req) return
    setPlan(null)
    setError(null)
    setOutcome(null)
    setPhase('planning')
    let alive = true
    window.gscca.planWrite(req.slot, req.source).then((r) => {
      if (!alive) return
      if (r.ok) setPlan(r.value)
      else setError(r.error)
      setPhase('review')
    })
    return () => {
      alive = false
    }
  }, [req])

  const write = async () => {
    if (!req) return
    setPhase('writing')
    const r = await window.gscca.executeWrite(req.slot, req.source)
    setOutcome(r)
    setPhase('done')
  }

  const isRestore = req?.source.kind === 'restore'
  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0
  const phaseLabel = { backup: 'Backing up the slot…', write: 'Writing…', verify: 'Reading back to verify…' }

  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && phase !== 'writing' && onClose()}>
      <DialogContent className="max-w-lg" hideClose={phase === 'writing'} onEscapeKeyDown={(e) => phase === 'writing' && e.preventDefault()} onPointerDownOutside={(e) => phase === 'writing' && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>
            {isRestore ? 'Restore' : 'Load into'} {req?.slotLabel}
          </DialogTitle>
          <DialogDescription>{plan ? `${req?.slotLabel} ← ${plan.sourceLabel}` : 'Reading the slot…'}</DialogDescription>
        </DialogHeader>

        {phase === 'planning' && (
          <div className="flex items-center gap-2 py-6 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Reading the current slot to see what would change…
          </div>
        )}
        {error && <ErrorBox>{error}</ErrorBox>}

        {plan && phase !== 'done' && (
          <div className="flex flex-col gap-2">
            <div className="rounded-lg border bg-muted/40 p-2.5">
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Now</div>
              <RemapList remaps={plan.before} names={names} />
            </div>
            <ArrowDown className="mx-auto size-4 text-muted-foreground" />
            <div className="rounded-lg border border-primary/40 bg-primary-soft/40 p-2.5">
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-primary">After</div>
              <RemapList remaps={plan.after} names={names} />
              {plan.afterNotes.length > 0 && <div className="mt-1.5 text-[11px] text-muted-foreground">{plan.afterNotes.join(' · ')}</div>}
            </div>
            {plan.warnings.map((w) => (
              <div key={w} className="flex gap-2 rounded-md bg-warning/12 p-2 text-xs text-warning">
                <AlertTriangle className="mt-px size-3.5 shrink-0" /> {w}
              </div>
            ))}
            <p className="text-xs text-muted-foreground">
              {plan.noop
                ? 'The slot already holds exactly this. Nothing needs to be written.'
                : `${plan.bytesChanged} byte(s) will change. The slot is backed up to the library first, then read back and checked byte for byte.`}
            </p>
          </div>
        )}

        {phase === 'writing' && (
          <div className="flex flex-col gap-1.5">
            <div className="text-xs text-muted-foreground">{progress ? phaseLabel[progress.phase] : 'Starting…'}</div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${progress?.phase === 'write' ? pct : progress?.phase === 'verify' ? 100 : 5}%` }} />
            </div>
          </div>
        )}

        {phase === 'done' && outcome && (
          <div className={cn('flex gap-2 rounded-lg p-3 text-[13px]', outcome.ok ? 'bg-success/12 text-success' : 'bg-danger/10 text-danger')}>
            {outcome.ok ? <CheckCircle2 className="mt-px size-4 shrink-0" /> : <XCircle className="mt-px size-4 shrink-0" />}
            <div className="flex flex-col gap-1">
              <span className="font-medium">{outcome.message}</span>
              {outcome.backupFile && <span className="break-all text-xs text-muted-foreground">Previous contents backed up to {outcome.backupFile}</span>}
            </div>
          </div>
        )}

        <DialogFooter>
          {phase === 'done' || error || plan?.noop ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              <Button variant="outline" onClick={onClose} disabled={phase === 'writing'}>
                Cancel
              </Button>
              <Button onClick={write} disabled={!plan || phase !== 'review'}>
                {phase === 'writing' && <Loader2 className="animate-spin" />}
                {isRestore ? 'Restore' : 'Load'} into {req?.slotLabel}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Edit details ----------

export function EditDialog({ profile, onClose, onDone }: { profile: ProfileView | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [name, setName] = useState('')
  const [game, setGame] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!profile) return
    setName(profile.name)
    setGame(profile.game)
    setNotes(profile.notes)
    setError(null)
  }, [profile])
  const save = async () => {
    if (!profile) return
    const r = await window.gscca.updateProfile(profile.id, { name, game, notes })
    if (r.ok) {
      onDone(`Saved “${r.value.name}”`)
      onClose()
    } else setError(r.error)
  }
  return (
    <Dialog open={!!profile} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit profile</DialogTitle>
          <DialogDescription>Remaps themselves are edited in GameSir Connect; here you can rename and add details.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Field label="Name">
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Game">
            <Input value={game} onChange={(e) => setGame(e.target.value)} />
          </Field>
          <Field label="Notes">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {profile && <p className="text-[11px] text-muted-foreground">Saved from a {profile.model} on firmware {profile.firmware}.</p>}
          {error && <ErrorBox>{error}</ErrorBox>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Delete ----------

export function DeleteDialog({ profile, onClose, onDone }: { profile: ProfileView | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setError(null), [profile])
  const del = async () => {
    if (!profile) return
    const r = await window.gscca.deleteProfile(profile.id)
    if (r.ok) {
      onDone(`Deleted “${profile.name}”`)
      onClose()
    } else setError(r.error)
  }
  return (
    <Dialog open={!!profile} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete “{profile?.name}”?</DialogTitle>
          <DialogDescription>The file is moved to the Recycle Bin where the folder supports it. The controller isn’t changed.</DialogDescription>
        </DialogHeader>
        {error && <ErrorBox>{error}</ErrorBox>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={del}>
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Settings ----------

export function SettingsDialog({ open, s, onClose, onToast }: { open: boolean; s: AppState; onClose: () => void; onToast: (msg: string, error?: boolean) => void }) {
  const [copy, setCopy] = useState(true)
  const themes: { v: ThemeSetting; label: string; icon: React.ReactNode }[] = [
    { v: 'system', label: 'System', icon: <Monitor /> },
    { v: 'light', label: 'Light', icon: <Sun /> },
    { v: 'dark', label: 'Dark', icon: <Moon /> }
  ]
  const choose = async () => {
    const r = await window.gscca.chooseLibraryFolder(copy)
    if (!r.ok) onToast(r.error, true)
    else if (r.value) onToast(`Library folder: ${r.value}`)
  }
  const reset = async () => {
    const r = await window.gscca.resetLibraryFolder()
    if (r.ok) onToast(`Library folder reset to ${r.value}`)
    else onToast(r.error, true)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label>Theme</Label>
          <div className="inline-flex w-fit rounded-lg border bg-muted p-0.5">
            {themes.map((t) => (
              <button
                key={t.v}
                onClick={() => window.gscca.setTheme(t.v)}
                className={cn('flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium [&_svg]:size-3.5', s.theme === t.v ? 'bg-card shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>Library folder</Label>
          <p className="text-xs text-muted-foreground">
            Profiles and their backups are stored here. Any folder works, including one synced by Google Drive or OneDrive, so your library can follow you to
            another computer. This setting is stored on this computer only.
          </p>
          <div className="flex items-center gap-2 rounded-md border bg-muted/50 px-2.5 py-1.5">
            <span className="min-w-0 flex-1 truncate font-mono text-xs" title={s.library.dir}>
              {s.library.dir}
            </span>
            {s.library.isDefault && <span className="text-[11px] text-muted-foreground">default</span>}
          </div>
          {!s.library.available && <ErrorBox>{s.library.error}</ErrorBox>}
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={copy} onCheckedChange={(v) => setCopy(v === true)} /> Copy the current profiles into the new folder (originals are kept)
          </label>
          <div className="flex gap-2">
            <Button size="sm" onClick={choose} disabled={s.busy}>
              <FolderOpen /> Change folder…
            </Button>
            <Button size="sm" variant="outline" onClick={() => window.gscca.openLibraryFolder()} disabled={!s.library.available}>
              Open
            </Button>
            {!s.library.isDefault && (
              <Button size="sm" variant="ghost" onClick={reset} disabled={s.busy}>
                Use default
              </Button>
            )}
          </div>
        </div>
        <p className="border-t pt-3 text-[11px] text-muted-foreground">
          GameSir Connect Companion App · unofficial, not affiliated with GameSir. Remaps are edited in GameSir Connect; this app saves and loads slots.
        </p>
      </DialogContent>
    </Dialog>
  )
}
