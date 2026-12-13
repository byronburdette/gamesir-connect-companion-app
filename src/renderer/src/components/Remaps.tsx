import type { RemapView } from '../../../shared/api'
import { cn } from '@/lib/utils'
import { Tip } from './ui/tooltip'

export function KeyCap({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-[19px] min-w-[19px] items-center justify-center rounded-[5px] border border-b-2 border-keycap-border bg-keycap px-1.5 font-sans text-[11px] font-semibold leading-none text-foreground',
        className
      )}
    >
      {children}
    </kbd>
  )
}

function RemapChip({ r, names }: { r: RemapView; names: Record<string, string> }) {
  const n = (c: string) => names[c] ?? c
  const extras = [r.turbo && 'turbo', r.toggle && 'toggle', r.macroSteps && `macro · ${r.macroSteps} steps`].filter(Boolean) as string[]
  return (
    <span className="inline-flex items-center gap-1">
      <KeyCap>{n(r.from)}</KeyCap>
      {r.disabled ? (
        <span className="text-[11px] text-muted-foreground">off</span>
      ) : r.to.length ? (
        <>
          <span className="text-muted-foreground">→</span>
          {r.to.map((c, i) => (
            <span key={i} className="inline-flex items-center gap-0.5">
              {i > 0 && <span className="text-[10px] text-muted-foreground">+</span>}
              <KeyCap className="border-primary/40 bg-primary-soft text-primary">{n(c)}</KeyCap>
            </span>
          ))}
        </>
      ) : null}
      {extras.length > 0 && <span className="text-[10px] text-muted-foreground">{extras.join(', ')}</span>}
    </span>
  )
}

export function RemapList({ remaps, names, max = 99, empty = 'No remaps', className }: { remaps: RemapView[]; names: Record<string, string>; max?: number; empty?: string; className?: string }) {
  if (!remaps.length) return <span className={cn('text-xs italic text-muted-foreground', className)}>{empty}</span>
  const shown = remaps.slice(0, max)
  const hidden = remaps.slice(max)
  return (
    <div className={cn('flex flex-wrap items-center gap-x-2.5 gap-y-1.5', className)}>
      {shown.map((r, i) => (
        <RemapChip key={i} r={r} names={names} />
      ))}
      {hidden.length > 0 && (
        <Tip content={<div className="flex flex-col gap-1">{hidden.map((r, i) => <RemapChip key={i} r={r} names={names} />)}</div>}>
          <span className="cursor-default text-[11px] text-muted-foreground">+{hidden.length} more</span>
        </Tip>
      )}
    </div>
  )
}
