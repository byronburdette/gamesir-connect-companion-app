// Shared wording for the Shift-layer features (SPEC.md "Shift layers").

export const AUTO_SHIFT_SECONDS = 2

/** Why auto-swap can't be switched on (hardware finding, 2026-12-13). */
function Unavailable() {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-warning/40 bg-warning/10 p-2 text-warning">
      <div className="font-semibold">Unavailable for now</div>
      <p>
        Tested on your Cyclone 2: whenever an app talks to the controller (to ask which slot is active), the controller suspends Shift for a moment. Checking
        every 2 seconds made about half of all Shift presses fail. Without talking to it, the controller doesn’t say when the slot changes. So this stays
        off until there’s a way to watch the slot that doesn’t break Shift.
      </p>
    </div>
  )
}

/** Tooltip / settings text for the auto-swap switch: what it does and what it costs. */
export function AutoShiftHelp({ available = true }: { available?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5 py-0.5 text-left">
      <div className="font-semibold">Auto-swap the Shift layer (off by default)</div>
      {!available && <Unavailable />}
      <p>
        While this app is open, it checks which slot is active every {AUTO_SHIFT_SECONDS} seconds. When you switch slots on the controller (and when you turn this
        on), it loads the Shift layer saved with that slot’s profile, so each game gets its own Shift setup.
      </p>
      <p>It only acts on slots that use Shift and match a library profile saved with a Shift layer. Other slots leave the Shift layer alone.</p>
      <div className="font-semibold">Effects</div>
      <ul className="list-disc pl-4">
        <li>A swap takes about a second, so Shift presses right after switching may still use the old layer.</li>
        <li>
          The app talks to the controller every {AUTO_SHIFT_SECONDS} seconds, and the controller suspends Shift while it does, so some Shift presses fail. It
          may also change how soon the controller goes to sleep.
        </li>
        <li>Pauses while GameSir Connect is open, while the controller is off or asleep, and whenever this app is closed.</li>
        <li>Each swap writes the Shift layer to the controller and checks it. A layer that isn’t saved in the library is backed up first.</li>
        <li>A Shift layer you load by hand stays until your next slot switch.</li>
      </ul>
    </div>
  )
}
