import { DndContext, DragOverlay, PointerSensor, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { BatteryWarning, Gamepad2, Loader2, RefreshCw, Unplug } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast, Toaster } from 'sonner'
import type { AppState, ProfileView, SlotView } from '../../shared/api'
import { capabilities, fmtDate, useAppState } from '@/lib/state'
import { DeleteDialog, EditDialog, SaveDialog, SettingsDialog, WriteDialog, type WriteRequest } from './components/Dialogs'
import { LibraryPanel } from './components/LibraryPanel'
import { ShiftCard } from './components/ShiftCard'
import { SlotCard } from './components/SlotCard'
import { TopBar } from './components/TopBar'
import { ButtonTester } from './components/ButtonTester'
import { Button } from './components/ui/button'
import { TooltipProvider } from './components/ui/tooltip'

function useDarkClass(): boolean {
  const query = '(prefers-color-scheme: dark)'
  const [dark, setDark] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const h = () => setDark(m.matches)
    m.addEventListener('change', h)
    return () => m.removeEventListener('change', h)
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])
  return dark
}

function EmptySlots({ s }: { s: AppState }) {
  const d = s.device
  const view =
    d.status === 'loading'
      ? { icon: <Loader2 className="size-6 animate-spin" />, title: 'Looking for your controller…', body: 'Checking for the dongle and reading the slots.' }
      : d.status === 'asleep'
        ? { icon: <BatteryWarning className="size-6" />, title: 'Controller is off or asleep', body: 'The dongle is plugged in. Press any button on the controller to wake it, then refresh.' }
        : d.status === 'ready'
          ? { icon: <Gamepad2 className="size-6" />, title: 'Controller connected', body: 'Click Refresh to read the slots.' }
          : s.connectRunning === 'yes'
          ? { icon: <Gamepad2 className="size-6" />, title: 'GameSir Connect is running', body: 'Close GameSir Connect to read the slots. Both apps can’t use the dongle at the same time.' }
          : d.status === 'unsupported'
            ? { icon: <Gamepad2 className="size-6" />, title: 'Unsupported model', body: 'A GameSir device is connected, but this app doesn’t support it yet.' }
            : d.status === 'error'
              ? { icon: <Unplug className="size-6" />, title: 'Couldn’t read the controller', body: `${d.error ?? ''} Wait a moment and click Refresh.${d.connection === 'wired' ? ' If it keeps happening on a USB cable, try another cable: some only charge reliably and drop the data connection.' : ''}` }
              : { icon: <Unplug className="size-6" />, title: 'No controller found', body: 'Plug in the dongle (or the USB cable) and switch the controller on.' }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-card/50 p-8 text-center">
      <div className="text-muted-foreground">{view.icon}</div>
      <div className="text-[15px] font-semibold">{view.title}</div>
      <p className="max-w-sm text-xs text-muted-foreground">{view.body}</p>
      {d.status !== 'loading' && (
        <Button variant="outline" size="sm" className="mt-2" onClick={() => window.gscca.refresh(true)} disabled={s.busy}>
          <RefreshCw className={s.busy ? 'animate-spin' : ''} /> Refresh
        </Button>
      )}
    </div>
  )
}

export default function App() {
  const s = useAppState()
  useDarkClass()
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [saveSlot, setSaveSlot] = useState<SlotView | null>(null)
  const [writeReq, setWriteReq] = useState<WriteRequest | null>(null)
  const [editing, setEditing] = useState<ProfileView | null>(null)
  const [deleting, setDeleting] = useState<ProfileView | null>(null)
  const [settings, setSettings] = useState(false)
  const [tester, setTester] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  const run = useCallback(
    async <T,>(label: string, f: () => Promise<{ ok: true; value: T } | { ok: false; error: string }>, done?: (v: T) => string | void) => {
      const r = await f()
      if (!r.ok) toast.error(`${label} failed`, { description: r.error })
      else {
        const msg = done?.(r.value)
        if (msg) toast.success(msg)
      }
    },
    []
  )

  // Drop the click-to-assign pick if that profile disappears.
  useEffect(() => {
    if (pickedId && s && !s.library.profiles.some((p) => p.id === pickedId)) setPickedId(null)
  }, [s, pickedId])

  // Tell the user when the Shift auto-swap acted (it runs in the background).
  const lastAuto = useRef<string | undefined>(undefined)
  useEffect(() => {
    const st = s?.autoShiftStatus
    if (!st || st.at === lastAuto.current) return
    const first = lastAuto.current === undefined && Date.now() - new Date(st.at).getTime() > 5000
    lastAuto.current = st.at
    if (first) return
    if (st.ok) toast.success('Shift layer swapped', { description: st.message })
    else toast.error('Shift auto-swap failed', { description: st.message })
  }, [s?.autoShiftStatus])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPickedId(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!s) return null
  const cap = capabilities(s)
  const picked = s.library.profiles.find((p) => p.id === pickedId) ?? null
  const dragged = s.library.profiles.find((p) => p.id === dragId) ?? null

  const requestLoad = (slot: SlotView, profileId: string) => {
    setPickedId(null)
    setWriteReq({ slot: slot.id, slotLabel: slot.label, source: { kind: 'profile', id: profileId } })
  }

  const onDragStart = (e: DragStartEvent) => setDragId((e.active.data.current?.profileId as string) ?? null)
  const requestShift = (profileId: string) => {
    setPickedId(null)
    setWriteReq({ slot: 'shift', slotLabel: 'the Shift layer', source: { kind: 'profile', id: profileId } })
  }

  const onDragEnd = (e: DragEndEvent) => {
    setDragId(null)
    const slotId = e.over?.data.current?.slot as string | undefined
    const profileId = e.active.data.current?.profileId as string | undefined
    if (e.over?.data.current?.shift && profileId && cap.canWrite) {
      const prof = s.library.profiles.find((x) => x.id === profileId)
      if (prof?.hasShift) requestShift(profileId)
      else if (prof) toast.info(`“${prof.name}” has no Shift layer of its own`)
      return
    }
    const slot = s.slots?.find((x) => x.id === slotId)
    if (slot && profileId && cap.canWrite) requestLoad(slot, profileId)
  }

  const slotCount = s.slots?.length ?? 0

  return (
    <TooltipProvider delayDuration={400}>
      <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
        <div className="flex h-full flex-col">
          <TopBar s={s} onSettings={() => setSettings(true)} onTester={() => setTester(true)} />
          <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_330px] gap-3 p-3">
            <section className="flex min-h-0 min-w-0 flex-col gap-2">
              <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">Controller slots</span>
                {s.slots && s.slotsStale && <span className="text-warning">· showing the last read{s.slotsReadAt ? ` (${fmtDate(s.slotsReadAt)})` : ''}; not current</span>}
                {s.slots && !s.slotsStale && <span>· drag a profile onto a slot, or click a profile then a slot</span>}
              </div>
              {s.slots ? (
                <>
                <div className={`grid min-h-0 flex-1 gap-3 ${slotCount > 2 ? 'grid-cols-2 grid-rows-2' : 'grid-cols-1'}`}>
                  {s.slots.map((slot) => (
                    <SlotCard
                      key={slot.id}
                      slot={slot}
                      active={String(s.activeSlot) === slot.id}
                      stale={s.slotsStale}
                      names={s.buttonNames}
                      profiles={s.library.profiles}
                      model={s.device.model}
                      canRead={cap.canRead}
                      canWrite={cap.canWrite}
                      readBlock={cap.deviceBlock}
                      writeBlock={cap.writeBlock}
                      picked={picked && (!s.device.model || picked.model === s.device.model) ? picked : null}
                      onSave={() => setSaveSlot(slot)}
                      onLoad={(id) => requestLoad(slot, id)}
                      onRestore={() => setWriteReq({ slot: slot.id, slotLabel: slot.label, source: { kind: 'restore' } })}
                    />
                  ))}
                </div>
                {s.shift && (
                  <ShiftCard
                    shift={s.shift}
                    stale={s.slotsStale}
                    names={s.buttonNames}
                    profiles={s.library.profiles}
                    model={s.device.model}
                    canWrite={cap.canWrite}
                    writeBlock={cap.writeBlock}
                    autoShift={s.autoShift}
                    autoShiftAvailable={s.autoShiftAvailable}
                    autoStatus={s.autoShiftStatus}
                    picked={picked && (!s.device.model || picked.model === s.device.model) ? picked : null}
                    dragged={dragged}
                    onLoad={requestShift}
                    onRestore={() => setWriteReq({ slot: 'shift', slotLabel: 'the Shift layer', source: { kind: 'restore' } })}
                    onUnload={() => setWriteReq({ slot: 'shift', slotLabel: 'the Shift layer', source: { kind: 'empty' } })}
                  />
                )}
                </>
              ) : (
                <EmptySlots s={s} />
              )}
            </section>
            <LibraryPanel
              s={s}
              canWrite={cap.canWrite}
              pickedId={pickedId}
              onPick={setPickedId}
              onEdit={setEditing}
              onDelete={setDeleting}
              onSettings={() => setSettings(true)}
              run={run}
            />
          </main>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragged && (
            <div className="rounded-lg border border-primary bg-card px-3 py-2 text-[13px] font-semibold shadow-2xl">
              {dragged.name}
            </div>
          )}
        </DragOverlay>
      </DndContext>

      <SaveDialog slot={saveSlot} onClose={() => setSaveSlot(null)} onSaved={(n) => toast.success(`Saved “${n}” to the library`)} />
      <WriteDialog req={writeReq} names={s.buttonNames} onClose={() => setWriteReq(null)} onSwitch={setWriteReq} />
      <EditDialog profile={editing} onClose={() => setEditing(null)} onDone={(m) => toast.success(m)} />
      <DeleteDialog profile={deleting} onClose={() => setDeleting(null)} onDone={(m) => toast.success(m)} />
      <ButtonTester open={tester} s={s} onClose={() => setTester(false)} />
      <SettingsDialog open={settings} s={s} onClose={() => setSettings(false)} onToast={(m, err) => (err ? toast.error(m) : toast.success(m))} />
      <Toaster position="bottom-right" theme={document.documentElement.classList.contains('dark') ? 'dark' : 'light'} richColors closeButton />
    </TooltipProvider>
  )
}
