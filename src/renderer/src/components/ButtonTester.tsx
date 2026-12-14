// Button tester: shows what the controller actually sends (gamepad, keyboard, mouse) so you can see a
// mapping's effect. Gamepad input comes from the browser Gamepad API (XInput), the same path games use;
// nothing is sent to the controller, and the app pauses its own reads while this is open, because any
// command to the controller suspends Shift (PROTOCOL.md §7).

import { useEffect, useRef, useState } from 'react'
import { Gamepad2, Keyboard, Mouse } from 'lucide-react'
import type { AppState } from '../../../shared/api'
import { cn } from '@/lib/utils'
import { RemapList } from './Remaps'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'

/** Standard Gamepad mapping → the labels the rest of the app uses. */
const PAD_BUTTONS = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LSB', 'RSB', 'D-Up', 'D-Down', 'D-Left', 'D-Right', 'Home']
const PRESS = 0.5
const DEADZONE = 0.2

const KEY_NAMES: Record<string, string> = {
  ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl', ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', AltLeft: 'L-Alt', AltRight: 'R-Alt',
  MetaLeft: 'L-Win', MetaRight: 'R-Win', Escape: 'Esc', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', ContextMenu: 'Menu key'
}
const keyName = (code: string) =>
  KEY_NAMES[code] ?? (code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ').replace(/^Page/, 'Page ') || '?')
const MOUSE_NAMES = ['Left click', 'Middle click', 'Right click', 'Back', 'Forward']

interface Ev {
  t: number
  kind: 'pad' | 'key' | 'mouse'
  text: string
}

export function ButtonTester({ open, s, onClose }: { open: boolean; s: AppState; onClose: () => void }) {
  const [pad, setPad] = useState<{ id: string; buttons: number[]; axes: number[] } | null>(null)
  const [keys, setKeys] = useState<string[]>([])
  const [mouse, setMouse] = useState<string[]>([])
  const [moving, setMoving] = useState(false)
  const [log, setLog] = useState<Ev[]>([])
  const prevPad = useRef<boolean[]>([])
  const moveTimer = useRef<number | undefined>(undefined)

  const add = (kind: Ev['kind'], text: string) => setLog((l) => [{ t: Date.now(), kind, text }, ...l].slice(0, 14))

  // Tell the main process: no controller reads while testing.
  useEffect(() => {
    if (!open) return
    void window.gscca.setTesting(true)
    setLog([])
    setKeys([])
    setMouse([])
    prevPad.current = []
    return () => void window.gscca.setTesting(false)
  }, [open])

  // Gamepad: poll every frame.
  useEffect(() => {
    if (!open) return
    let raf = 0
    const tick = () => {
      const gp = [...navigator.getGamepads()].find((g): g is Gamepad => !!g && g.connected)
      if (gp) {
        const buttons = gp.buttons.map((b) => b.value)
        const down = buttons.map((v) => v > PRESS)
        down.forEach((d, i) => {
          if (d !== !!prevPad.current[i] && PAD_BUTTONS[i]) add('pad', `${PAD_BUTTONS[i]} ${d ? 'down' : 'up'}`)
        })
        prevPad.current = down
        setPad({ id: gp.id, buttons, axes: [...gp.axes] })
      } else setPad(null)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [open])

  // Keyboard and mouse: capture everything while open, so a mapped key (Esc, Tab, Alt…) doesn't act on the app.
  useEffect(() => {
    if (!open) return
    const kd = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      const k = keyName(e.code || e.key)
      setKeys((ks) => (ks.includes(k) ? ks : [...ks, k]))
      add('key', `${k} down`)
    }
    const ku = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const k = keyName(e.code || e.key)
      setKeys((ks) => ks.filter((x) => x !== k))
      add('key', `${k} up`)
    }
    const md = (e: MouseEvent) => {
      const m = MOUSE_NAMES[e.button] ?? `Button ${e.button}`
      setMouse((ms) => (ms.includes(m) ? ms : [...ms, m]))
      add('mouse', `${m} down`)
      if (e.button === 3 || e.button === 4) e.preventDefault()
    }
    const mu = (e: MouseEvent) => {
      const m = MOUSE_NAMES[e.button] ?? `Button ${e.button}`
      setMouse((ms) => ms.filter((x) => x !== m))
      add('mouse', `${m} up`)
    }
    const wh = (e: WheelEvent) => {
      if (e.deltaY) add('mouse', e.deltaY < 0 ? 'Wheel up' : 'Wheel down')
      if (e.deltaX) add('mouse', e.deltaX < 0 ? 'Wheel left' : 'Wheel right')
    }
    const mv = () => {
      setMoving(true)
      window.clearTimeout(moveTimer.current)
      moveTimer.current = window.setTimeout(() => setMoving(false), 150)
    }
    const cm = (e: Event) => e.preventDefault()
    // Releasing everything when focus leaves avoids keys that look stuck.
    const blur = () => {
      setKeys([])
      setMouse([])
    }
    window.addEventListener('keydown', kd, true)
    window.addEventListener('keyup', ku, true)
    window.addEventListener('mousedown', md, true)
    window.addEventListener('mouseup', mu, true)
    window.addEventListener('wheel', wh, true)
    window.addEventListener('mousemove', mv, true)
    window.addEventListener('contextmenu', cm, true)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', kd, true)
      window.removeEventListener('keyup', ku, true)
      window.removeEventListener('mousedown', md, true)
      window.removeEventListener('mouseup', mu, true)
      window.removeEventListener('wheel', wh, true)
      window.removeEventListener('mousemove', mv, true)
      window.removeEventListener('contextmenu', cm, true)
      window.removeEventListener('blur', blur)
    }
  }, [open])

  const active = s.slots?.find((x) => String(s.activeSlot) === x.id)
  const on = (i: number) => (pad?.buttons[i] ?? 0) > PRESS

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-h-[94vh] max-w-3xl overflow-y-auto"
        // Esc and clicks may be what a mapping sends: only the close button closes the tester.
        onEscapeKeyDown={(e) => e.preventDefault()}
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Button tester</DialogTitle>
          <DialogDescription>
            Press buttons on the controller to see what it sends to the PC. While this is open, the app doesn’t talk to the controller, so Shift works normally.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[1fr_250px] gap-3">
          <div className="flex flex-col gap-3">
            <Panel icon={<Gamepad2 />} title="Gamepad" sub={pad ? 'Controller input, as games see it' : 'Press any button on the controller…'}>
              <div className="flex flex-col gap-2.5">
                <div className="flex items-end justify-between gap-2">
                  <Trigger label="LT" v={pad?.buttons[6] ?? 0} />
                  <div className="flex gap-1.5">
                    <Chip on={on(4)}>LB</Chip>
                    <Chip on={on(8)}>View</Chip>
                    <Chip on={on(16)}>Home</Chip>
                    <Chip on={on(9)}>Menu</Chip>
                    <Chip on={on(5)}>RB</Chip>
                  </div>
                  <Trigger label="RT" v={pad?.buttons[7] ?? 0} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <Stick label="LSB" x={pad?.axes[0] ?? 0} y={pad?.axes[1] ?? 0} pressed={on(10)} />
                  <div className="grid grid-cols-3 gap-1">
                    <span />
                    <Chip on={on(12)}>↑</Chip>
                    <span />
                    <Chip on={on(14)}>←</Chip>
                    <span />
                    <Chip on={on(15)}>→</Chip>
                    <span />
                    <Chip on={on(13)}>↓</Chip>
                    <span />
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    <span />
                    <Chip on={on(3)}>Y</Chip>
                    <span />
                    <Chip on={on(2)}>X</Chip>
                    <span />
                    <Chip on={on(1)}>B</Chip>
                    <span />
                    <Chip on={on(0)}>A</Chip>
                    <span />
                  </div>
                  <Stick label="RSB" x={pad?.axes[2] ?? 0} y={pad?.axes[3] ?? 0} pressed={on(11)} />
                </div>
              </div>
            </Panel>

            <div className="grid grid-cols-2 gap-3">
              <Panel icon={<Keyboard />} title="Keyboard" sub="Keys held now">
                <div className="flex min-h-7 flex-wrap gap-1.5">
                  {keys.length ? keys.map((k) => <Chip key={k} on>{k}</Chip>) : <span className="text-xs text-muted-foreground">None</span>}
                </div>
              </Panel>
              <Panel icon={<Mouse />} title="Mouse" sub="Buttons held now">
                <div className="flex min-h-7 flex-wrap gap-1.5">
                  {mouse.map((m) => (
                    <Chip key={m} on>
                      {m}
                    </Chip>
                  ))}
                  <Chip on={moving}>Moving</Chip>
                </div>
              </Panel>
            </div>

            {active && (
              <div className="rounded-lg border p-2.5 text-xs">
                <div className="mb-1.5 font-medium">
                  {active.label}
                  {active.match ? ` · ${active.match.name}` : ''} <span className="font-normal text-muted-foreground">(active slot when the app last read the controller)</span>
                </div>
                <RemapList remaps={active.remaps} names={s.buttonNames} />
                {active.usesShift && s.shift && (
                  <div className="mt-2">
                    <div className="mb-1 text-muted-foreground">While Shift is held, these replace the slot’s remaps (other buttons send their normal gamepad input):</div>
                    <RemapList remaps={s.shift.remaps} names={s.buttonNames} />
                  </div>
                )}
              </div>
            )}
          </div>

          <Panel title="Events" sub="Newest first">
            <ol className="flex flex-col gap-0.5 font-mono text-[11px]">
              {log.length === 0 && <li className="font-sans text-xs text-muted-foreground">Nothing yet.</li>}
              {log.map((e, i) => (
                <li key={e.t + ':' + i} className={cn('flex gap-2', i === 0 && 'font-semibold')}>
                  <span className="w-12 shrink-0 text-muted-foreground">{e.kind === 'pad' ? 'pad' : e.kind === 'key' ? 'key' : 'mouse'}</span>
                  <span>{e.text}</span>
                </li>
              ))}
            </ol>
          </Panel>
        </div>

        <p className="text-[11px] text-muted-foreground">
          L4 and R4 have no button of their own on the PC: if they aren’t mapped, pressing them shows nothing. Keys Windows keeps for itself (such as the
          Windows key or Alt+Tab) may not show up. The active slot can’t be read while testing; switch slots on the controller and watch what changes.
        </p>
      </DialogContent>
    </Dialog>
  )
}

function Panel({ icon, title, sub, children }: { icon?: React.ReactNode; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-2.5">
      <div className="flex items-baseline gap-2">
        <span className="flex items-center gap-1.5 text-[13px] font-medium [&_svg]:size-3.5 [&_svg]:text-muted-foreground">
          {icon}
          {title}
        </span>
        {sub && <span className="text-[11px] text-muted-foreground">{sub}</span>}
      </div>
      {children}
    </div>
  )
}

function Chip({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex h-7 min-w-7 items-center justify-center rounded-md border px-1.5 text-xs font-medium transition-colors duration-75',
        on ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-muted-foreground'
      )}
    >
      {children}
    </span>
  )
}

function Trigger({ label, v }: { label: string; v: number }) {
  return (
    <div className="flex w-14 flex-col items-center gap-1">
      <div className="relative h-10 w-5 overflow-hidden rounded border bg-card">
        <div className="absolute inset-x-0 bottom-0 bg-primary" style={{ height: `${Math.round(v * 100)}%` }} />
      </div>
      <span className={cn('text-[11px] font-medium', v > PRESS ? 'text-primary' : 'text-muted-foreground')}>
        {label} {Math.round(v * 100)}%
      </span>
    </div>
  )
}

function Stick({ label, x, y, pressed }: { label: string; x: number; y: number; pressed: boolean }) {
  const moved = Math.hypot(x, y) > DEADZONE
  return (
    <div className="flex flex-col items-center gap-1">
      <div className={cn('relative size-16 rounded-full border-2 bg-card', pressed ? 'border-primary' : moved ? 'border-primary/50' : 'border-border')}>
        <span
          className={cn('absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full', moved || pressed ? 'bg-primary' : 'bg-muted-foreground')}
          style={{ left: `${50 + x * 40}%`, top: `${50 + y * 40}%` }}
        />
      </div>
      <span className={cn('text-[11px] font-medium', pressed ? 'text-primary' : 'text-muted-foreground')}>{label}</span>
    </div>
  )
}
