import { useDraggable } from '@dnd-kit/core'
import { AlertTriangle, Copy, FileDown, FileUp, FolderOpen, GripVertical, Layers, MoreHorizontal, Pencil, Search, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AppState, ProfileView } from '../../../shared/api'
import { cn } from '@/lib/utils'
import { RemapList } from './Remaps'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu'
import { Input } from './ui/input'
import { Tip } from './ui/tooltip'

interface ItemProps {
  p: ProfileView
  names: Record<string, string>
  picked: boolean
  foreign: boolean
  draggable: boolean
  onPick: () => void
  onEdit: () => void
  onDuplicate: () => void
  onExport: () => void
  onDelete: () => void
}

function ProfileItem(x: ItemProps) {
  const { p } = x
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `profile-${p.id}`, data: { profileId: p.id }, disabled: !x.draggable })
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={x.onPick}
      className={cn(
        'group relative flex cursor-pointer gap-2 rounded-lg border bg-card p-2.5 transition hover:border-primary/40',
        x.picked && 'border-primary bg-primary-soft/50 ring-1 ring-primary',
        isDragging && 'opacity-40',
        x.foreign && 'opacity-70'
      )}
    >
      <GripVertical className={cn('mt-0.5 size-3.5 shrink-0 text-muted-foreground/60', !x.draggable && 'invisible')} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-semibold" title={p.name}>
            {p.name}
          </span>
          {p.duplicateName && (
            <Tip content="Another profile has the same name. This is often a cloud sync conflict copy; rename or delete one.">
              <AlertTriangle className="size-3.5 shrink-0 text-warning" />
            </Tip>
          )}
          {p.hasShift && (
            <Tip
              content={
                <div className="flex flex-col gap-1.5 py-0.5">
                  <span>Has its own Shift layer. Loading the profile offers to load it too; you can also drop the profile on the Shift layer card.</span>
                  <RemapList remaps={p.shiftRemaps} names={x.names} max={8} />
                </div>
              }
              className="p-2"
            >
              <Badge variant="muted">
                <Layers /> Shift
              </Badge>
            </Tip>
          )}
          {p.shiftMissing && (
            <Tip content="Its slot uses Shift, but it was saved without a Shift layer. Save the slot again to keep one with it.">
              <Badge variant="warning">
                <Layers /> no Shift layer
              </Badge>
            </Tip>
          )}
          {x.foreign && <Badge variant="info">{p.model}</Badge>}
        </div>
        {(p.game || p.notes) && (
          <div className="mt-0.5 truncate text-xs text-muted-foreground" title={[p.game, p.notes].filter(Boolean).join(' · ')}>
            {p.game && <span className="font-medium text-foreground/80">{p.game}</span>}
            {p.game && p.notes && ' · '}
            {p.notes}
          </div>
        )}
        <RemapList remaps={p.remaps} names={x.names} max={4} className="mt-1.5" />
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100"
            aria-label={`${p.name} options`}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onSelect={x.onEdit}>
            <Pencil /> Rename / edit details…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={x.onDuplicate}>
            <Copy /> Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={x.onExport}>
            <FileUp /> Export…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem danger onSelect={x.onDelete}>
            <Trash2 /> Delete…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

interface Props {
  s: AppState
  canWrite: boolean
  pickedId: string | null
  onPick: (id: string | null) => void
  onEdit: (p: ProfileView) => void
  onDelete: (p: ProfileView) => void
  onSettings: () => void
  run: <T>(label: string, f: () => Promise<{ ok: true; value: T } | { ok: false; error: string }>, done?: (v: T) => string | void) => void
}

export function LibraryPanel({ s, canWrite, pickedId, onPick, onEdit, onDelete, onSettings, run }: Props) {
  const [q, setQ] = useState('')
  const lib = s.library
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return lib.profiles
    return lib.profiles.filter((p) => [p.name, p.game, p.notes].some((v) => v.toLowerCase().includes(t)))
  }, [q, lib.profiles])

  return (
    <section className="flex min-h-0 flex-col rounded-xl border bg-muted/40">
      <div className="flex items-center gap-2 px-3 pt-3">
        <h2 className="text-[13px] font-semibold">Library</h2>
        <Badge variant="muted">{lib.profiles.length}</Badge>
        <div className="ml-auto flex items-center">
          <Tip content="Import profile files">
            <Button variant="ghost" size="icon-sm" disabled={!lib.available || s.busy} aria-label="Import" onClick={() => run('Import', () => window.gscca.importProfiles(), (v) => (v.imported.length || v.failed.length ? `Imported ${v.imported.length}${v.failed.length ? `, ${v.failed.length} failed: ${v.failed.join('; ')}` : ''}` : undefined))}>
              <FileDown />
            </Button>
          </Tip>
          <Tip content="Open the library folder">
            <Button variant="ghost" size="icon-sm" disabled={!lib.available} aria-label="Open library folder" onClick={() => window.gscca.openLibraryFolder()}>
              <FolderOpen />
            </Button>
          </Tip>
        </div>
      </div>
      <button className="truncate px-3 pt-0.5 text-left text-[11px] text-muted-foreground hover:text-foreground" title={`${lib.dir}\nClick to change`} onClick={onSettings}>
        {lib.dir}
      </button>

      {!lib.available ? (
        <div className="m-3 rounded-lg border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
          {lib.error}
          <Button variant="outline" size="sm" className="mt-2" onClick={onSettings}>
            Choose another folder…
          </Button>
        </div>
      ) : (
        <>
          <div className="relative px-3 pt-2">
            <Search className="pointer-events-none absolute left-5 top-1/2 mt-1 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, game or notes" className="pl-7" />
          </div>
          {pickedId && (
            <div className="mx-3 mt-2 flex items-center gap-2 rounded-md bg-primary-soft px-2 py-1 text-xs text-primary">
              Now click a slot to load it.
              <button className="ml-auto" onClick={() => onPick(null)} aria-label="Cancel">
                <X className="size-3.5" />
              </button>
            </div>
          )}
          <div className="mt-2 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 pb-3">
            {list.map((p) => (
              <ProfileItem
                key={p.id}
                p={p}
                names={s.buttonNames}
                picked={pickedId === p.id}
                foreign={!!s.device.model && p.model !== s.device.model}
                draggable={canWrite && (!s.device.model || p.model === s.device.model)}
                onPick={() => onPick(pickedId === p.id ? null : p.id)}
                onEdit={() => onEdit(p)}
                onDuplicate={() => run('Duplicate', () => window.gscca.duplicateProfile(p.id), (v) => `Created “${v.name}”`)}
                onExport={() => run('Export', () => window.gscca.exportProfile(p.id), (v) => (v ? `Exported to ${v}` : undefined))}
                onDelete={() => onDelete(p)}
              />
            ))}
            {!lib.profiles.length && (
              <p className="mt-6 px-4 text-center text-xs text-muted-foreground">No profiles yet. Use “Save as…” on a slot to add one.</p>
            )}
            {lib.profiles.length > 0 && !list.length && <p className="mt-6 text-center text-xs text-muted-foreground">Nothing matches “{q}”.</p>}
            {lib.unreadable.length > 0 && (
              <p className="mt-2 text-[11px] text-warning">
                {lib.unreadable.length} file(s) couldn’t be read: {lib.unreadable.join(', ')}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  )
}
