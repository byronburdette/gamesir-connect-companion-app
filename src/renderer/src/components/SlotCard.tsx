import { useDroppable } from '@dnd-kit/core'
import { ChevronDown, Download, History, Layers, MoreHorizontal, Save, Star, Vibrate } from 'lucide-react'
import type { ProfileView, SlotView } from '../../../shared/api'
import { cn } from '@/lib/utils'
import { fmtDate } from '@/lib/state'
import { RemapList } from './Remaps'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu'
import { Tip } from './ui/tooltip'

interface Props {
  slot: SlotView
  active: boolean
  stale: boolean
  names: Record<string, string>
  profiles: ProfileView[]
  model?: string
  canRead: boolean
  canWrite: boolean
  readBlock: string | null
  writeBlock: string | null
  /** A library profile picked for click-to-assign. */
  picked: ProfileView | null
  onSave: () => void
  onLoad: (profileId: string) => void
  onRestore: () => void
}

export function SlotCard(p: Props) {
  const { slot } = p
  const { setNodeRef, isOver, active: dragging } = useDroppable({ id: `slot-${slot.id}`, data: { slot: slot.id }, disabled: !p.canWrite })
  const loadable = p.profiles.filter((x) => !p.model || x.model === p.model)
  const pickMode = !!p.picked && p.canWrite

  return (
    <div
      ref={setNodeRef}
      onClick={pickMode ? () => p.onLoad(p.picked!.id) : undefined}
      className={cn(
        'relative flex min-h-0 flex-col gap-2.5 rounded-xl border bg-card p-3.5 shadow-sm transition',
        p.active && 'border-primary/50 ring-1 ring-primary/30',
        dragging && p.canWrite && 'border-dashed',
        isOver && 'border-primary bg-primary-soft/60 ring-2 ring-primary',
        pickMode && 'cursor-pointer hover:border-primary hover:bg-primary-soft/40',
        p.stale && 'opacity-60'
      )}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex h-6 items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{slot.label}</span>
            {p.active && (
              <Badge>
                <Star className="fill-current" /> Active
              </Badge>
            )}
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
            {slot.match ? (
              <span className="truncate text-[15px] font-semibold" title={slot.match.name}>
                {slot.match.name}
              </span>
            ) : (
              <span className="text-[15px] font-semibold text-warning">Unsaved / modified</span>
            )}
            {slot.shiftFit === 'own' && (
              <Tip content="This slot uses Shift, and its profile’s own Shift layer is the one loaded on the controller.">
                <Badge variant="success">
                  <Layers /> Shift
                </Badge>
              </Tip>
            )}
            {slot.shiftFit === 'other' && (
              <Tip content="This slot’s profile has its own Shift layer, but a different one is loaded, so its Shift button does someone else’s actions. Load its layer from the Shift layer card.">
                <Badge variant="warning">
                  <Layers /> {slot.shiftOtherName ? `Shift: ${slot.shiftOtherName}’s` : 'Shift: another layer'}
                </Badge>
              </Tip>
            )}
            {slot.shiftFit === 'empty' && (
              <Tip content="The Shift layer is unloaded, so holding this slot’s Shift button gives plain gamepad input. Load this profile’s own layer from the Shift layer card.">
                <Badge variant="warning">
                  <Layers /> Shift layer empty
                </Badge>
              </Tip>
            )}
            {slot.shiftFit === 'unsaved' && (
              <Tip content="This slot uses Shift, but its profile was saved without a Shift layer. Save the slot again (Save as…, replace) to keep the current Shift layer with it.">
                <Badge variant="warning">
                  <Layers /> Shift not saved
                </Badge>
              </Tip>
            )}
            {slot.match?.vibrationDiffers && (
              <Tip content="Same profile, but the vibration strength was changed on the controller (hotkey). Loading the profile would reset it.">
                <Badge variant="muted">
                  <Vibrate /> vibration differs
                </Badge>
              </Tip>
            )}
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`${slot.label} options`} onClick={(e) => e.stopPropagation()}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={!slot.restorable || !p.canWrite} onSelect={p.onRestore}>
              <History /> Restore previous
            </DropdownMenuItem>
            {slot.restorable && (
              <DropdownMenuLabel className="max-w-64 font-normal">
                Puts back what was in this slot before {slot.restorable.replacedWith} was loaded ({fmtDate(slot.restorable.createdAt)}).
              </DropdownMenuLabel>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        <RemapList remaps={slot.remaps} names={p.names} max={10} />
        {slot.notes.length > 0 && (
          <ul className="mt-2 flex flex-col gap-0.5 text-[11px] text-muted-foreground">
            {slot.notes.map((n) => (
              <li key={n}>· {n}</li>
            ))}
          </ul>
        )}
      </div>

      {pickMode ? (
        <div className="rounded-md border border-dashed border-primary/60 bg-primary-soft/50 px-2 py-1.5 text-center text-xs font-medium text-primary">
          {slot.match?.id === p.picked!.id && !slot.match.vibrationDiffers ? `Already holds “${p.picked!.name}”` : `Click to load “${p.picked!.name}” here`}
        </div>
      ) : (
        <div className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
          <Tip content={p.readBlock ?? 'Save this slot to the library under a name'}>
            <span className="flex-1">
              <Button variant="outline" size="sm" className="w-full" disabled={!p.canRead} onClick={p.onSave}>
                <Save /> Save as…
              </Button>
            </span>
          </Tip>
          <DropdownMenu>
            <Tip content={p.writeBlock ?? 'Choose a library profile to put in this slot (or drag one here)'}>
              <span className="flex-1">
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="w-full" disabled={!p.canWrite || !loadable.length}>
                    <Download /> Load profile… <ChevronDown className="opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
              </span>
            </Tip>
            <DropdownMenuContent align="end" className="max-h-72 overflow-y-auto">
              {loadable.map((x) => (
                <DropdownMenuItem key={x.id} onSelect={() => p.onLoad(x.id)}>
                  <span className="truncate">{x.name}</span>
                  {x.game && <span className="ml-auto truncate pl-3 text-[11px] text-muted-foreground">{x.game}</span>}
                </DropdownMenuItem>
              ))}
              {p.profiles.length > loadable.length && <DropdownMenuSeparator />}
              {p.profiles.length > loadable.length && (
                <DropdownMenuLabel className="font-normal">{p.profiles.length - loadable.length} profile(s) for other models hidden</DropdownMenuLabel>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  )
}
