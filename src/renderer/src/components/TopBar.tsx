import { AlertTriangle, BatteryWarning, Download, ExternalLink, Gamepad2, Joystick, Loader2, Plug, RefreshCw, Settings, Unplug, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import type { AppState } from '../../../shared/api'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'

function Status({ s }: { s: AppState }) {
  const d = s.device
  const conn = d.connection === 'wired' ? 'USB cable' : 'the 2.4 GHz dongle'
  switch (d.status) {
    case 'loading':
      return (
        <Badge variant="muted">
          <Loader2 className="animate-spin" /> Looking for the controller…
        </Badge>
      )
    case 'ready':
      return (
        <Badge variant="success">
          <Plug /> {d.modelName} · connected via {conn}
        </Badge>
      )
    case 'connect_running':
      return (
        <Badge variant="success">
          <Plug /> {d.modelName} · connected via {conn}
        </Badge>
      )
    case 'asleep':
      return (
        <Tip content="The dongle is plugged in, but the controller is off, asleep or not paired. Press a button to wake it, then refresh.">
          <Badge variant="warning">
            <BatteryWarning /> {d.modelName}: dongle plugged in · controller off or asleep
          </Badge>
        </Tip>
      )
    case 'unsupported':
      return (
        <Badge variant="info">
          <Gamepad2 /> Unsupported model: {d.unsupported?.map((u) => `${u.product ?? 'unknown'} (${u.vidpid})`).join(', ')}
        </Badge>
      )
    case 'error':
      return (
        <Tip content={d.error}>
          <Badge variant="danger">
            <XCircle /> Controller error
          </Badge>
        </Tip>
      )
    default:
      return (
        <Badge variant="muted">
          <Unplug /> No controller found
        </Badge>
      )
  }
}

export function TopBar({ s, onSettings, onTester }: { s: AppState; onSettings: () => void; onTester: () => void }) {
  const d = s.device
  return (
    <header className="flex flex-col border-b bg-card">
      <div className="flex h-12 items-center gap-3 px-4">
        <div className="flex shrink-0 items-center gap-2 font-semibold whitespace-nowrap">
          <span className="grid size-6 place-items-center rounded-md bg-primary text-primary-foreground">
            <Gamepad2 className="size-4" />
          </span>
          <span className="text-[14px]">Connect Companion</span>
        </div>
        <div className="mx-1 h-5 w-px bg-border" />
        <Status s={s} />
        {d.firmware && (
          <span className="min-w-0 truncate text-xs text-muted-foreground" title={`Firmware ${d.firmware}${d.dongleFirmware ? ` · dongle ${d.dongleFirmware}` : ''}`}>
            Firmware {d.firmware}
            {d.dongleFirmware ? ` · dongle ${d.dongleFirmware}` : ''}
          </span>
        )}
        {d.status === 'ready' && d.tested === false && <Badge variant="info">Untested model · read-only</Badge>}
        <div className="ml-auto flex shrink-0 items-center gap-1 whitespace-nowrap">
          {s.update.status === 'ready' && (
            <Tip content={`Version ${s.update.version} is downloaded. Restart now to install it, or it installs when you close the app.`}>
              <Button
                size="sm"
                disabled={s.busy}
                onClick={async () => {
                  const r = await window.gscca.installUpdate()
                  if (!r.ok) toast.error(r.error)
                }}
              >
                <Download /> Restart to update
              </Button>
            </Tip>
          )}
          {s.connectInstalled && (
            <Tip
              content={
                s.connectRunning === 'yes'
                  ? 'GameSir Connect is already open.'
                  : 'Open GameSir Connect to edit remaps. This app stops using the controller until you close Connect; then save the slot here.'
              }
            >
              {/* span: a disabled button gets no hover, so the tooltip needs a wrapper */}
              <span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={s.busy || s.connectRunning === 'yes'}
                  onClick={async () => {
                    const r = await window.gscca.openGameSirConnect()
                    if (!r.ok) toast.error(r.error)
                  }}
                >
                  <ExternalLink /> GameSir Connect
                </Button>
              </span>
            </Tip>
          )}
          <Tip content="Button tester: see what each button sends (gamepad, keys, mouse)">
            <Button variant="ghost" size="sm" onClick={onTester}>
              <Joystick /> Test buttons
            </Button>
          </Tip>
          <Tip content="Re-read the controller and library">
            <Button variant="ghost" size="sm" onClick={() => window.gscca.refresh(true)} disabled={s.busy}>
              <RefreshCw className={s.busy ? 'animate-spin' : ''} /> Refresh
            </Button>
          </Tip>
          <Tip content="Settings">
            <Button variant="ghost" size="icon-sm" onClick={onSettings} aria-label="Settings">
              <Settings />
            </Button>
          </Tip>
        </div>
      </div>
      {s.connectRunning !== 'no' && (
        <div className="flex items-center gap-2 border-t border-warning/30 bg-warning/12 px-4 py-1.5 text-xs font-medium text-warning">
          <AlertTriangle className="size-3.5" />
          {s.connectRunning === 'yes'
            ? 'GameSir Connect is running. Everything that uses the controller is turned off until you close it (both apps can’t share the dongle).'
            : 'Couldn’t check whether GameSir Connect is running, so the controller won’t be used.'}
        </div>
      )}
    </header>
  )
}
