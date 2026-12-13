# PLAN.md: build checklist

Requirements live in SPEC.md. This file tracks progress. Stop after each numbered step for review. Tick items as they're done and add notes for future sessions under each step.

## Step 0: Project setup (no code)

- [x] `git init`; `.gitignore` covering `node_modules/`, `out/`, `dist/`, backups, raw dumps (`dumps/`, `*.bin`) and profile library test data
- [x] CLAUDE.md with standing rules (stack, conventions, safety rules, "read SPEC.md / PLAN.md")
- [x] Initial commit (SPEC.md, PLAN.md, CLAUDE.md, .gitignore)

## Step 1: Reverse engineering, read-only → PROTOCOL.md

- [x] Extract a copy of `app.asar` to `d:\webapps\gamesir-re\` (outside the repo). Nothing under Program Files is modified.
- [x] Find the C2 transport: straight `node-hid` from JS, a native DLL (`sapjoyuniapis_*`) or the local 127.0.0.1 service. **If it's a native DLL or a service, stop and report.**
- [x] Device open: VID/PID, interface, usage page/usage, which collection (`MI_01&Col04`), report ID and report size
- [x] Read path: command bytes, chunking, block size per block (slots 1–4, Shift, Light), acks, checksum
- [x] Write path: `WriteProfile(Index, Offset, Length)` packet layout, maximum chunk size, acks, whether a commit/save command follows
- [x] Info commands: firmware version, active slot (`ReadCurrentProfileAck`), connection/paired state (`RefreshProfileAck`). Controller-off behaviour is still open: settled on hardware in step 2
- [x] Block layout → remap decoding (`newProfileBytes`, `_RawProfile` fields, `MappingList` / `CanMappingKeys` codes → display names)
- [x] Bytes that would break hash matching (slot index, checksum, counters inside a block)
- [x] Commands that must never be sent (DFU, firmware, reset): list their opcodes as a denylist (became an allowlist plus write bounds)
- [x] Which processes GameSir Connect leaves running after its window closes (for the "is it running" check)
- [x] Decision: whether saved profiles include Shift and Light, with the reasoning
- [x] Model survey: VID/PID, code path or DLL, and whether each model shares the C2 protocol (Tarantula Pro, Super Nova / Nova Pro, Tegenaria Lite, Nova 2 Lite)
- [x] Write PROTOCOL.md and commit. **Stop for review.**

### Notes for future sessions

- The C2 uses plain node-hid from JS (`proxyC2`); the DLLs belong to other models. Report IDs: out `0x0F`, in `0x10`, gamepad noise `0x12`. Usage page `0xFFF0`.
- Blocks: slots 1–4 and Shift (5) are 680 bytes; Light (0x20) is 635. 58 bytes per chunk. No checksum, no commit command.
- `main.log` `[debug] ReadProfileComplete` lines hold the full block; `[Recv]` lines are corrupted. `vuex.json` only has devices while Connect runs.
- User approved (2026-12-13): the identity hash skips vibration bytes `0x20–0x23` (shows a "vibration differs" note); the Shift/Light handling in PROTOCOL.md §7. Next: step 2.
- Extracted and pretty-printed sources: `d:\webapps\gamesir-re\pretty\main.js`. Line references are in PROTOCOL.md.

## Step 2: Read path (protocol module + CLI)

- [x] Project skeleton: electron-vite + React + TypeScript scaffold; `node-hid` prebuilt binary confirmed to load under `ELECTRON_RUN_AS_NODE=1`
- [x] `gscca.cmd` wrapper running the CLI on Electron's Node
- [x] `src/protocol/`: driver interface (`detect`, `listBlocks`, `getInfo`, `getActiveSlot`, `readBlock`, `writeRange`, `decode`, `slotCount`, `buttonNames`, `capabilities`, `tested`) and a driver registry. No Electron imports.
- [x] HID transport helper: open → operate → close for every operation; never held open
- [x] GameSir Connect process check. While it's running, no device opens (enumeration only).
- [x] Cyclone 2 driver, read side: `detect`, `listBlocks`, `getInfo`, `getActiveSlot`, `readBlock`, `decode`
- [x] Profile file format (display name, game, notes, origin: model/firmware/driver/format version, raw block data) and library I/O with file-name sanitizing
- [x] CLI `list` (device status, firmware, active slot, per-slot remap summary and library match) and `save <slot> <name>` (`--force` to overwrite)
- [x] Offline `gscca selftest` (guard, detection, file names, decoder on Connect's logged blocks, hash mask)
- [x] Hardware test (Connect closed): `gscca list`, `gscca dump`, save all 4 slots (2026-12-13: firmware 3.4.6, dongle 1.2.1, active slot 1)
- [x] Custom library location (user request): `gscca library set <folder> [--copy]`, per-machine `settings.json`, loud failure if the folder is unavailable, sync-conflict duplicate warning
- [x] Verify against GameSir Connect after it re-reads: decoded fields vs `vuex.json` `_RawProfile` / `KeyProfiles`, and raw bytes vs the `[debug] ReadProfileComplete` lines in `main.log` (full blocks). `vuex.json` is read while Connect is open. A small `verify` script does both.
- [x] Settle the open hardware questions (PROTOCOL.md §10): controller-off behaviour, firmware reply bytes. Result: all 6 blocks byte-identical to Connect's reads; all decoded fields identical to vuex.json for slots 1–4 and Shift.
- [x] Notes and commit. **Stop for review.**

### Notes for future sessions (step 2)

- Setup after `npm install`: run `npx install-electron` (npm's install-script policy skips Electron's binary download). The node-hid N-API prebuild loads under Electron's Node (24.x).
- Build the CLI with `npm run build:cli` and run it via `gscca.cmd`. `GSCCA_HOME` overrides the data folder (default `%APPDATA%\gamesirconnectcompanionapp`).
- Dongle PID 0x0575 = controller off or asleep (enumeration only); 0x100B = config interface available.
- `gscca verify` reads only files (main.log, vuex.json, latest dump), so it's safe while Connect is open.

## Step 3: Write path (CLI), carefully

- [x] Cyclone 2 `writeRange`, sending only the profile-write command. The transport enforces the command allowlist and bounds (`idx` 1–4, `offset+len ≤ 680`, `len ≤ 58`).
- [x] Diff engine: saved bytes vs current block → minimal changed ranges
- [x] Automatic backup before every write (`<library>/backups/slot<N>-<timestamp>.json`; library unavailable → refuse the write)
- [x] Read back after writing; byte-for-byte verification
- [x] Refuse to load onto a different model; warn when the firmware differs
- [x] CLI `diff <name> <slot>`, `load <name> <slot>` with `--dry-run` (prints packets, sends nothing), `restore <slot>` (newest backup)
- [x] Dry-run test on slot 4; show output
- [x] **Ask before the first real write.** Then do a real load to slot 4, verify, power-cycle the controller, verify again (persistence), restore, verify.
- [x] Notes and commit. **Stop for review.**

### Notes for future sessions (step 3)

- Proven 2026-12-13 on slot 4: load "Slot 2 test" (2 one-byte writes at 0xB3/0x152, acks `10 06 00`), read-back OK; **survived a power cycle** (no commit command needed); GameSir Connect re-read it identically (`gscca verify`); `restore 4` put it back and a second restore was a no-op.
- `cyclone2.tested = true` now, so `--allow-untested` is no longer needed; real writes still need `--yes`.
- Busy acks (`06 01`) were never seen; the retry path is untested on hardware.
- A real *interrupted* write (controller sleeping or dongle pulled mid-write) hasn't been tested. The error message names the backup; step 5 covers it.
- Backups: `<library>/backups/slot<N>-<ISO time>.json`, `reason: load|restore`. "Restore previous" uses the newest `load` backup.
- Test helpers (not in the repo): wake alert and power-cycle prompt scripts using a Windows balloon notification plus sounds and `gscca status` / `gscca wait-awake`.

## Step 4: Electron app (UI only, no new protocol code)

- [x] Main process: IPC handlers wrapping the protocol module and library; typed preload API
- [x] Tailwind + shadcn/ui setup; theme from `nativeTheme` with a manual override (dark first)
- [x] Top bar: status (connected / not found / controller off / Connect running / unsupported model with VID/PID), firmware, Refresh; refresh on window focus
- [x] Slot cards (count from the driver): matched profile or "Unsaved / modified", key-cap remap summary, active marker, Save as… / Load profile…
- [x] Library panel: list, rename, duplicate, delete, import/export, Open library folder, **choose library folder** (e.g. Google Drive; uses `src/library/settings.ts`)
- [x] Assign by drag (dnd-kit) or click-then-click
- [x] Load flow: old → new preview, confirm, progress, read-back verify, result; "Restore previous" from the newest backup
- [x] Device actions disabled (stale data shown) while GameSir Connect is running
- [x] Fits ~1000×700 without scrolling; loading state at startup; closing the window quits
- [x] Notes and commit. **Stop for review.**

**Notes for future sessions (step 4, 2026-12-13):**
- Layout: `src/shared/api.ts` is the IPC contract (one `gscca:invoke` channel with a method allowlist and a sender check, plus `gscca:state` / `gscca:progress` events). `src/main/service.ts` (AppService) owns all state and serializes device work through `exclusive()`. The renderer only renders `AppState`.
- shadcn-style components are hand-written on Radix in `src/renderer/src/components/ui/` (no shadcn CLI). Tailwind v4 tokens live in `index.css`.
- Slot reads are cached: a full read runs on startup, on Refresh and after writes, and on window focus only if the last read is over 60 s old. Focus otherwise re-enumerates only.
- Dev screenshot hook in `src/main/index.ts`: `GSCCA_SCREENSHOT=<png>` (optional `GSCCA_SCREENSHOT_DELAY` ms, `GSCCA_THEME=dark|light`) captures the window and quits. For driving the UI, launch with `--remote-debugging-port=9333` and send CDP `Input.dispatchMouseEvent` (real mouse events; Radix menus need pointerdown).
- Verified on hardware through the UI: click-to-assign "Slot 2 test" → slot 4 (2 bytes, backup written, verified), "Restore previous" from the slot menu (verified), and a drag-and-drop of "Slot 4 test" onto slot 4 (no-op plan, nothing written). Connect running → banner, empty / stale slots, drag disabled. Slot 4 is back to its original contents.
- Not done: loading the Shift layer (opt-in). Profiles store the Shift block, but the guard still refuses idx 5 writes; the library shows a "Shift" badge with a "not supported yet" tooltip. It needs a decision before being built.
- The renderer bundle is ~1.1 MB (not split); that's fine for a local app.


## Step 5: Shift layers, polish and packaging

Shift layers (SPEC.md "Shift layers"; PROTOCOL.md §7):
- [x] Protocol: Shift = button mapped to 231; Fun_Data shift_en is the stick/D-pad swap (decoder fixed). Guard and `writeSlot` accept the Shift block (idx 5, bounded); backups `shift-<ts>.json`; `gscca restore shift`
- [x] Hardware test (2026-12-13): the Shift layer fully replaces the slot while held (no fallback), a Shift write takes effect immediately, and it persists across a power cycle. Restored afterwards
- [x] Profiles: `saveSlot` stores `blocks.shift` when the slot maps a button to Shift; profile view shows the Shift remaps (badge tooltip) and flags profiles saved without one
- [x] Load dialog: explicit "Also load its Shift layer" choice (ticked by default) with a Shift preview, naming other slots that use Shift
- [x] Shift card: whose Shift layer is loaded (exact match), its remaps, which slots use it; drop or click-to-assign a profile to hot-swap only its Shift layer; Restore previous
- [x] Slot cards: Shift badge (own / another layer / not saved)
- [x] CLI: `load-shift <name>`; `load` needs `--shift` or `--no-shift` for a profile with a Shift layer; `list` shows the Shift layer, its owner and each slot's fit
- [x] Selftest: Shift detection from 231 mappings; the stick/D-pad note; no-Shift profile refused as a Shift source
- [x] Auto-swap switch (user request): built with the tooltip, but locked off after hardware tests showed that watching the slot suspends Shift (PROTOCOL.md §7 "App mode"). User decision: keep it simple, **hide the switch** (shown only with `GSCCA_EXPERIMENTAL_AUTO_SHIFT=1`); the other approaches are in SPEC.md "Future ideas"

**Notes for future sessions (Shift layers, 2026-12-13):**
- Verified on hardware through the UI (slot 4 + Shift layer only, everything restored afterwards): load with "Also load its Shift layer" (slot unchanged, Shift written + backed up), Shift card Restore previous, drag onto the Shift card (dialog), drag of a profile without a Shift layer (notice, no dialog), slot badge amber → green.
- Auto-swap tests: the app swapped correctly on slot change (with a backup of the unsaved layer it replaced), but Shift itself became unreliable while the app polled. The probes (open-only, heartbeat-only, query-only, passive listening) and the guided test window are dev scripts in the session scratchpad, not in the repo; the results table is in PROTOCOL.md §7.
- `writeSlot` takes `savedElsewhere`: it skips the backup only when the current contents are byte-identical to a library profile's block (used by auto-swap so swaps don't fill the backups folder).
- `withController(found, fn, log, { prepare: false })` opens without the heartbeat.
- Settings load strips a UTF-8 BOM (PowerShell 5 / Notepad add one).

Polish and packaging:
- [x] Errors: dongle unplugged, controller asleep, write interrupted part-way (offer restore from backup)
  - Live status: the main process enumerates every 3 s (no device opened) and republishes on any change (unplugged, asleep, Connect started, cable). It reads slots only while the window is focused; otherwise slots are marked stale until focus.
  - Interrupted write: `writeSlot` throws `WriteFailure` (block + backup file); the dialog offers **Try again** and **Put back previous contents…** (switches to a restore of that block). Fault injection for tests: `GSCCA_TEST_INTERRUPT_AFTER_RANGES=N`.
  - Tested 2026-12-13: interrupted "Slot 2 test" → slot 4 after 1 of 2 ranges, restored from the dialog, verified. Dongle unplug/replug, controller asleep and cable connect all showed up live in the app.
- [x] Wired USB support, if it's easy
  - Already in the driver (PIDs 0x101D, 0x1053). Proven on 0x1053 (2026-12-13): `list` matches the dongle read exactly; slot 4 load + restore verified; the app works. Labelled "USB cable".
  - A flaky cable made the controller drop off USB ("Device Descriptor Request Failed"); the app showed a read error, then "No controller found". The error view now suggests another cable; README says so too.
- [x] Generic app icon; `electron-builder` NSIS installer (Start menu, desktop shortcut, uninstaller)
  - Icon: `build/icon.svg` → `build/icon.png` (512 px, rendered with Electron offscreen; no image tools needed). Rerender after editing the SVG.
  - `npm run dist` → `release/GameSir-Connect-Companion-Setup-<ver>.exe` (per-user, assisted, x64, unsigned). `asarUnpack` keeps node-hid's native binary outside the asar; `npmRebuild: false` (prebuild only).
  - Installed CLI: `build/gscca.cmd` is copied next to the exe and runs `resources\app.asar\out\cli\index.js` with `ELECTRON_RUN_AS_NODE=1`.
  - Tested 2026-12-13: packaged app reads the controller (screenshot); silent install (`/S /D=…`) → CLI `status`/`list`/`selftest` OK, Start menu + desktop shortcuts; silent uninstall removes files, shortcuts and the uninstall registry key, keeps `%APPDATA%` settings.
- [x] README (install, SmartScreen warning for the unsigned installer, CLI usage, safety notes, unofficial disclaimer)
- [x] Notes and commit. **Stop for review.**
