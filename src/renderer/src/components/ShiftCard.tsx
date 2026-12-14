import { useDroppable } from '@dnd-kit/core'
import { CheckCircle2, ChevronDown, Download, Eraser, History, Info, Layers, MoreHorizontal, XCircle } from 'lucide-react'
import type { AutoShiftStatus, ProfileView, ShiftView } from '../../../shared/api'
import { cn } from '@/lib/utils'
import { fmtDate } from '@/lib/state'
import { AutoShiftHelp } from '@/lib/shift'
import { RemapList } from './Remaps'
import { Button } from './ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './ui/dropdown-menu'
import { Switch } from './ui/switch'
import { Tip } from './ui/tooltip'

interface Props {
  shift: ShiftView
  stale: boolean
  names: Record<string, string>
  profiles: ProfileView[]
  model?: string
  canWrite: boolean
  writeBlock: string | null
  autoShift: boolean
  autoShiftAvailable: boolean
  autoStatus?: AutoShiftStatus
  /** Profile picked for click-to-assign, or being dragged. */
  picked: ProfileView | null
  dragged: ProfileView | null
  onLoad: (profileId: string) => void
  onRestore: () => void
  onUnload: () => void
}

/** The controller's one Shift layer: whose it is, which slots use it, hot-swap target, auto-swap switch. */
export function ShiftCard(p: Props) {
  const { shift } = p
  const { setNodeRef, isOver } = useDroppable({ id: 'shift', data: { shift: true }, disabled: !p.canWrite })
  const withShift = p.profiles.filter((x) => x.hasShift && (!p.model || x.model === p.model))
  const pickMode = !!p.picked && p.canWrite
  const dragging = p.dragged && p.canWrite
  const owner = shift.matches[0]
  const alreadyLoaded = (x: ProfileView | null) => !!x && shift.matches.some((m) => m.id === x.id)

  let banner: string | null = null
  if (pickMode || dragging) {
    const x = (p.dragged ?? p.picked)!
    banner = !x.hasShift
      ? `“${x.name}” has no Shift layer of its own`
      : alreadyLoaded(x)
        ? `Its Shift layer is already loaded`
        : dragging
          ? `Drop to load the Shift layer of “${x.name}”`
          : `Click to load the Shift layer of “${x.name}”`
  }
  const target = p.dragged ?? p.picked
  const accepts = !!target?.hasShift

  const controls = (
    <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {/* Auto-swap is hidden while it can't work (it suspends Shift; PROTOCOL.md §7). */}
      {p.autoShiftAvailable && (
      <Tip content={<AutoShiftHelp available={p.autoShiftAvailable} />} className="max-w-md p-3" side="top">
        <label className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-1 text-xs font-medium', p.autoShiftAvailable ? 'cursor-pointer hover:bg-muted' : 'text-muted-foreground')}>
          <Switch
            checked={p.autoShift}
            disabled={!p.autoShiftAvailable && !p.autoShift}
            onChange={(v) => window.gscca.setAutoShift(v)}
            label="Auto-swap the Shift layer when the slot changes"
          />
          Auto-swap
          <Info className="size-3.5 text-muted-foreground" />
        </label>
      </Tip>
      )}
      <DropdownMenu>
        <Tip content={p.writeBlock ?? (withShift.length ? 'Load the Shift layer saved with a profile (or drop a profile here)' : 'No library profile has its own Shift layer yet')}>
          <span>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" disabled={!p.canWrite || !withShift.length}>
                <Download /> Load Shift layer… <ChevronDown className="opacity-60" />
              </Button>
            </DropdownMenuTrigger>
          </span>
        </Tip>
        <DropdownMenuContent align="end" className="max-h-72 overflow-y-auto">
          {withShift.map((x) => (
            <DropdownMenuItem key={x.id} onSelect={() => p.onLoad(x.id)}>
              <span className="truncate">{x.name}</span>
              {alreadyLoaded(x) && <span className="ml-auto pl-3 text-[11px] text-muted-foreground">loaded</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )

  return (
    <div
      ref={setNodeRef}
      onClick={pickMode && accepts ? () => p.onLoad(p.picked!.id) : undefined}
      className={cn(
        'flex shrink-0 flex-col gap-1.5 rounded-xl border bg-card px-3.5 py-2.5 shadow-sm transition',
        dragging && accepts && 'border-dashed',
        isOver && accepts && 'border-primary bg-primary-soft/60 ring-2 ring-primary',
        pickMode && accepts && 'cursor-pointer hover:border-primary hover:bg-primary-soft/40',
        p.stale && 'opacity-60'
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Layers className="size-4 shrink-0 text-primary" />
        <span className="shrink-0 whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-muted-foreground">Shift layer</span>
        <span className="min-w-0 truncate text-[14px] font-semibold" title={shift.matches.map((m) => m.name).join(', ')}>
          {owner ? (
            <>
              {owner.name}
              {shift.matches.length > 1 && <span className="font-normal text-muted-foreground"> +{shift.matches.length - 1} more</span>}
            </>
          ) : (
            <span className="font-medium text-muted-foreground">{shift.remaps.length ? 'Not saved with any profile' : 'Empty'}</span>
          )}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          · {shift.usedBy.length ? `used by ${shift.usedBy.map((u) => u.label).join(', ')}` : 'no slot uses Shift'}
        </span>
        <div className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Shift layer options">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={!shift.remaps.length || !p.canWrite} onSelect={p.onUnload}>
                <Eraser /> Unload Shift layer…
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!shift.restorable || !p.canWrite} onSelect={p.onRestore}>
                <History /> Restore previous
              </DropdownMenuItem>
              {shift.restorable && (
                <DropdownMenuLabel className="max-w-64 font-normal">
                  Puts back the Shift layer from before {shift.restorable.replacedWith} was loaded ({fmtDate(shift.restorable.createdAt)}).
                </DropdownMenuLabel>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {banner ? (
        <div
          className={cn(
            'rounded-md border border-dashed px-2 py-1 text-center text-xs font-medium',
            accepts ? 'border-primary/60 bg-primary-soft/50 text-primary' : 'border-border text-muted-foreground'
          )}
        >
          {banner}
        </div>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <RemapList remaps={shift.remaps} names={p.names} max={5} className="min-w-0 flex-1" />
          {p.autoShift && p.autoStatus && (
            <span className={cn('flex shrink-0 items-center gap-1 text-[11px]', p.autoStatus.ok ? 'text-muted-foreground' : 'text-danger')} title={p.autoStatus.message}>
              {p.autoStatus.ok ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}
              {p.autoStatus.ok ? `auto-swapped ${new Date(p.autoStatus.at).toLocaleTimeString()}` : 'auto-swap failed'}
            </span>
          )}
          {controls}
        </div>
      )}
    </div>
  )
}
