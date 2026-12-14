import { AlertTriangle, ArrowDown, CheckCircle2, FolderOpen, Layers, Loader2, Monitor, Moon, RefreshCw, Sun, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AppState, PlanView, ProfileView, SlotView, ThemeSetting, WriteOutcome, WriteSourceRef } from '../../../shared/api'
import { cn } from '@/lib/utils'
import { useProgress } from '@/lib/state'
import { AutoShiftHelp } from '@/lib/shift'
import { Switch } from './ui/switch'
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
  /** A slot id, or 'shift' for the Shift layer alone. */
  slot: string
  slotLabel: string
  source: WriteSourceRef
}

function Section({ title, tone, children }: { title: string; tone: 'now' | 'after'; children: React.ReactNode }) {
  return (
    <div className={cn('rounded-lg border p-2.5', tone === 'now' ? 'bg-muted/40' : 'border-primary/40 bg-primary-soft/40')}>
      <div className={cn('mb-1.5 text-[11px] font-semibold uppercase tracking-wide', tone === 'now' ? 'text-muted-foreground' : 'text-primary')}>{title}</div>
      {children}
    </div>
  )
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2 rounded-md bg-warning/12 p-2 text-xs text-warning">
      <AlertTriangle className="mt-px size-3.5 shrink-0" /> <div>{children}</div>
    </div>
  )
}

const userList = (us: { label: string; name?: string }[]) => us.map((u) => (u.name ? `${u.label} (${u.name})` : u.label)).join(', ')

export function WriteDialog({
  req,
  names,
  onClose,
  onSwitch
}: {
  req: WriteRequest | null
  names: Record<string, string>
  onClose: () => void
  /** Replace this request with another (used to offer a restore after a failed write). */
  onSwitch: (req: WriteRequest) => void
}) {
  const [plan, setPlan] = useState<PlanView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [phase, setPhase] = useState<'planning' | 'review' | 'writing' | 'done'>('planning')
  const [outcome, setOutcome] = useState<WriteOutcome | null>(null)
  const [withShift, setWithShift] = useState(true)
  const progress = useProgress()

  useEffect(() => {
    if (!req) return
    setPlan(null)
    setError(null)
    setOutcome(null)
    setWithShift(true)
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
    const r = await window.gscca.executeWrite(req.slot, req.source, { withShift: !!plan?.shift && withShift })
    setOutcome(r)
    setPhase('done')
  }

  const isRestore = req?.source.kind === 'restore'
  const isUnload = req?.source.kind === 'empty'
  const isShift = req?.slot === 'shift'
  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0
  const what = progress?.block === 'shift' ? 'the Shift layer' : 'the slot'
  const phaseLabel = { backup: `Backing up ${what}…`, write: `Writing ${what}…`, verify: `Reading ${what} back to verify…` }
  const shiftWrites = !!plan?.shift && withShift && !plan.shift.noop
  const nothingToDo = !!plan && plan.noop && !shiftWrites
  const title = isShift ? (isUnload ? 'Unload the Shift layer' : isRestore ? 'Restore the Shift layer' : 'Load a Shift layer') : `${isRestore ? 'Restore' : 'Load into'} ${req?.slotLabel}`
  const action = isShift ? (isUnload ? 'Unload Shift layer' : isRestore ? 'Restore Shift layer' : 'Load Shift layer') : `${isRestore ? 'Restore' : 'Load'} into ${req?.slotLabel}`

  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && phase !== 'writing' && onClose()}>
      <DialogContent className="max-w-lg" hideClose={phase === 'writing'} onEscapeKeyDown={(e) => phase === 'writing' && e.preventDefault()} onPointerDownOutside={(e) => phase === 'writing' && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{plan ? `${isShift ? 'Shift layer' : req?.slotLabel} ← ${plan.sourceLabel}` : `Reading ${isShift ? 'the Shift layer' : 'the slot'}…`}</DialogDescription>
        </DialogHeader>

        {phase === 'planning' && (
          <div className="flex items-center gap-2 py-6 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Reading the controller to see what would change…
          </div>
        )}
        {error && <ErrorBox>{error}</ErrorBox>}

        {plan && phase !== 'done' && (
          <div className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto pr-1">
            <Section title={isShift ? 'Shift layer now' : 'Now'} tone="now">
              <RemapList remaps={plan.before} names={names} />
            </Section>
            <ArrowDown className="mx-auto size-4 shrink-0 text-muted-foreground" />
            <Section title={isShift ? 'Shift layer after' : 'After'} tone="after">
              <RemapList remaps={plan.after} names={names} />
              {plan.afterNotes.length > 0 && <div className="mt-1.5 text-[11px] text-muted-foreground">{plan.afterNotes.join(' · ')}</div>}
            </Section>
            {plan.warnings.map((w) => (
              <Warn key={w}>{w}</Warn>
            ))}
            {isUnload && (
              <p className="text-xs text-muted-foreground">
                All of the Shift layer’s remaps are switched off. Holding Shift then gives normal gamepad input. Stick and trigger settings stay as they are.
                You can undo this with <span className="font-medium text-foreground">Restore previous</span>.
              </p>
            )}
            {isShift && !isUnload && plan.shiftUsers && (
              <p className="text-xs text-muted-foreground">
                {plan.shiftUsers.length
                  ? `Slots that use Shift, and will use this layer: ${userList(plan.shiftUsers)}.`
                  : 'No slot uses Shift right now, so this changes nothing until a slot maps a button to Shift.'}
              </p>
            )}
            {plan.shift && (
              <div className="flex flex-col gap-2 rounded-lg border p-2.5">
                <label className="flex items-start gap-2 text-[13px] font-medium">
                  <Checkbox className="mt-0.5" checked={withShift} disabled={phase !== 'review'} onCheckedChange={(v) => setWithShift(v === true)} />
                  <span>
                    <Layers className="mr-1 inline size-3.5 text-primary" />
                    Also load its Shift layer
                    <span className="block text-xs font-normal text-muted-foreground">
                      This profile was saved with its own Shift layer. The controller has one Shift layer for all slots.
                    </span>
                  </span>
                </label>
                {withShift &&
                  (plan.shift.noop ? (
                    <p className="text-xs text-muted-foreground">Its Shift layer is already loaded.</p>
                  ) : (
                    <>
                      <Section title="Shift layer now" tone="now">
                        <RemapList remaps={plan.shift.before} names={names} />
                      </Section>
                      <Section title="Shift layer after" tone="after">
                        <RemapList remaps={plan.shift.after} names={names} />
                      </Section>
                      {plan.shift.otherUsers.length > 0 && (
                        <Warn>
                          Also uses Shift: {userList(plan.shift.otherUsers)}. While this layer is loaded, the Shift button there does this profile’s Shift actions.
                        </Warn>
                      )}
                    </>
                  ))}
                {!withShift && <p className="text-xs text-muted-foreground">The controller keeps its current Shift layer; this profile’s Shift button will use that one.</p>}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {nothingToDo
                ? `${isShift ? 'The Shift layer' : 'The slot'} already holds exactly this. Nothing needs to be written.`
                : `${plan.noop ? 'The slot is unchanged. ' : `${plan.bytesChanged} byte(s) will change. `}Everything written is backed up to the library first, then read back and checked byte for byte.`}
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
              {outcome.backupFiles.filter((f) => !outcome.message.includes(f)).map((f) => (
                <span key={f} className="break-all text-xs text-muted-foreground">
                  Previous contents backed up to {f}
                </span>
              ))}
            </div>
          </div>
        )}

        <DialogFooter>
          {phase === 'done' && outcome && !outcome.ok ? (
            <>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              {outcome.restorable && outcome.failedBlock && (
                <Button
                  variant="outline"
                  onClick={() =>
                    onSwitch({
                      slot: outcome.failedBlock!,
                      slotLabel: outcome.failedBlock === 'shift' ? 'the Shift layer' : `Slot ${outcome.failedBlock}`,
                      source: { kind: 'restore' }
                    })
                  }
                >
                  Put back previous contents…
                </Button>
              )}
              <Button onClick={write}>Try again</Button>
            </>
          ) : phase === 'done' || error || nothingToDo ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              <Button variant="outline" onClick={onClose} disabled={phase === 'writing'}>
                Cancel
              </Button>
              <Button onClick={write} disabled={!plan || phase !== 'review'}>
                {phase === 'writing' && <Loader2 className="animate-spin" />}
                {action}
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
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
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
        {s.autoShiftAvailable && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Switch
              checked={s.autoShift}
              disabled={!s.autoShiftAvailable && !s.autoShift}
              onChange={(v) => window.gscca.setAutoShift(v)}
              label="Auto-swap the Shift layer when the slot changes"
            />
            <Label>Auto-swap the Shift layer when you switch slots</Label>
          </div>
          <div className="rounded-md border bg-muted/40 p-2.5 text-xs text-muted-foreground [&_.font-semibold]:text-foreground">
            <AutoShiftHelp available={s.autoShiftAvailable} />
          </div>
        </div>
        )}
        <UpdateSection s={s} />
        <p className="border-t pt-3 text-[11px] text-muted-foreground">
          GameSir Connect Companion App · unofficial, not affiliated with GameSir. Remaps are edited in GameSir Connect; this app saves and loads slots.
        </p>
      </DialogContent>
    </Dialog>
  )
}

function UpdateSection({ s }: { s: AppState }) {
  const u = s.update
  const line =
    u.status === 'unsupported'
      ? 'Development copy: updates only apply to the installed app.'
      : u.status === 'checking'
        ? 'Checking for updates…'
        : u.status === 'none'
          ? 'You have the latest version.'
          : u.status === 'downloading'
            ? `Downloading version ${u.version}… ${u.percent ?? 0}%`
            : u.status === 'ready'
              ? `Version ${u.version} is ready. It installs when you restart the app.`
              : u.status === 'error'
                ? `Couldn’t check for updates (${u.error}).`
                : 'Updates are checked when the app starts.'
  return (
    <div className="flex flex-col gap-1.5">
      <Label>Updates</Label>
      <p className="text-xs text-muted-foreground">
        Version {u.current || '?'}. {line}
      </p>
      <div className="flex gap-2">
        {u.status === 'ready' ? (
          <Button size="sm" onClick={() => window.gscca.installUpdate()} disabled={s.busy}>
            <RefreshCw /> Restart to update
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => window.gscca.checkForUpdates()}
            disabled={u.status === 'unsupported' || u.status === 'checking' || u.status === 'downloading'}
          >
            Check for updates
          </Button>
        )}
      </div>
    </div>
  )
}
