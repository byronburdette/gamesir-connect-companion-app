# Project: GameSir Connect Companion App (Electron app, Cyclone 2 first)

## Name

- Product name: **GameSir Connect Companion App**. Package, folder and repo name: `gamesirconnectcompanionapp`. CLI command: `gscca`.
- It is an unofficial tool, not affiliated with GameSir; the README and About dialog say so.

## Goal

Build a Windows desktop app for managing the onboard profile slots of GameSir controllers, starting with the **Cyclone 2** (the only one I own and can test). The controller only has 4 slots, and GameSir Connect (the official app) has no export/import. I want a **library of named profiles** and a **visual interface where I click to put a named profile into a slot**. Remaps themselves will still be edited in GameSir Connect. This app only saves and loads.

## Architecture

- **Electron app**, scaffolded with `electron-vite`, using Vite + React (TypeScript is fine) for the UI.
- **Main process:** owns all controller access via `node-hid`, plus profile library file I/O and backups. `node-hid` must come from a prebuilt binary: this machine has no MSVC compiler, so building from source is not an option. node-hid v3 uses N-API, which should make the binary ABI-stable; confirm it loads under Electron before relying on it.
- **Renderer (React UI):** talks to the main process only through a small, typed IPC API exposed by a preload script (`contextIsolation: true`, `nodeIntegration: false`). No HTTP server and no open ports.
- **Protocol module:** keep all controller communication in one standalone module that has no Electron dependency, so the app and the CLI can both use it. It includes a **read-only decoder** (raw bytes → remaps with internal codes) used for remap summaries and for verification. There is **no encoder**: the app only ever writes back raw bytes it has previously read and saved.
- **Library:** `profiles/<file>.json` in a **user-chosen library folder** (default: `<app data>/profiles`; with an "Open library folder" button and a setting to change it). It's just a folder: local, Google Drive, OneDrive or anything else. Nothing is provider-specific, so profiles follow the user between computers if the folder is synced, one file per profile, with the display name, game name, notes, origin metadata and the raw block data. File names are a sanitized form of the display name (Windows-illegal characters `<>:"/\|?*` replaced, collisions de-duplicated). The display name stored inside the JSON is the source of truth.
- **Library location:** a per-machine setting in `<app data>/settings.json` (never inside the library), shared by the app and the CLI (`gscca library set <folder> [--copy]`). If the configured folder is unavailable (drive not mounted, Drive not running), fail with a clear message, never fall back silently to the local default. Writes are atomic (temp file + rename), and profiles with duplicate display names (e.g. cloud sync conflict copies) are flagged.
- **Backups live in the library folder**, in a `backups/` subfolder (`backups/slot<N>-<timestamp>.json`), so they move with the profiles and "Restore previous" works on any computer pointed at the same folder. If the folder is unavailable, writes to the controller are refused (no backup = no write); making the folder available is the user's responsibility. Dumps (`gscca dump`, a developer diagnostic) stay in local app data.
- **CLI:** a small CLI on the same protocol module (`list`, `save <slot> <name>`, `load <name> <slot>`, `diff <name> <slot>`, with `--dry-run` on every write command; `save` onto an existing name requires `--force`), for testing and as a fallback. The CLI runs on **Electron's own Node** (`ELECTRON_RUN_AS_NODE=1`, wrapped in a `gscca.cmd`), not on the system Node, so there is only one runtime and one `node-hid` binary to worry about.
- **Repository:** git, initialized in the project folder. The extracted copy of GameSir Connect's `app.asar` lives **outside** the repo (`d:\webapps\gamesir-re\`), since it is GameSir's code. `.gitignore` excludes backups, raw dumps and profile library test data.

## Multi-model design

GameSir Connect also supports the Tarantula Pro, Super Nova / Nova Pro, Tegenaria Lite and Nova 2 Lite. Fully supporting them is out of scope for now, but design the app so they can be added later without a rewrite:

- **Driver interface for each model:**
  - Static: `detect(hidDeviceInfo)` (VID/PID/interface/usage match, no device open), `slotCount`, `buttonNames` (internal code → display name), `capabilities` (gyro, back buttons, Shift layer, lighting, etc.), `tested` (whether writes have been proven on real hardware).
  - `listBlocks()`: the writable blocks the model has, e.g. slots `1`–`4`, `shift`, `light`, each with its size.
  - `getInfo()`: firmware version, connection type (dongle / wired), and whether the controller is actually reachable (dongle present but controller off or unpaired is a distinct state).
  - `getActiveSlot()`: which slot is currently active.
  - `readBlock(id)`: the full raw bytes of one block.
  - `writeRange(id, offset, bytes)`: write a byte range within a block, the same way GameSir Connect does. A load diffs the saved bytes against the current block and writes only the changed ranges.
  - `decode(id, bytes)`: read-only decode into remaps (internal codes), for summaries.
  - The Cyclone 2 is the first and only fully supported driver.
- **Profile files record their origin:** model, firmware version, driver version and a format version. The app refuses to load a profile onto a different model and warns when the firmware version differs.
- **The UI comes from the driver:** number of slot cards, button names and capability-dependent sections. Nothing should be hard-coded to the Cyclone 2 outside its driver.
- **Untested models:** if the survey in step 1 shows another model uses the same protocol family, a driver for it may be added with **reading only**, marked "untested" in the UI, and with writing locked behind an explicit setting. Never enable writes for a model that hasn't been tested on real hardware.
- A connected controller with no driver shows as "Unsupported model" (with its VID/PID), not an error.

## App lifecycle

- Package with `electron-builder` as a normal Windows installer: Start menu entry, desktop shortcut, app icon, uninstaller.
- Opening the app shows the window right away with a loading state while the main process looks for the dongle and reads the slots, then shows the UI.
- Closing the window quits the app completely. No tray icon and no background process.
- The main process must **not** hold the HID device open while idle. Open the dongle for each read/save/load operation and close it immediately afterwards, so GameSir Connect can use the dongle whenever this app isn't actively working.
- Refresh status (controller connected, GameSir Connect running) on window focus and with a "Refresh" button, rather than by holding the device open.
- **While GameSir Connect is running, the app opens no device at all** (no reads, no writes). HID enumeration, which doesn't open anything, is still allowed, so the UI can say "Dongle plugged in — close GameSir Connect to continue". "Running" means any GameSir Connect process, including any background or tray process that stays after its window is closed (step 1 finds out what those are).
- Packaging uses a generic app icon (no GameSir branding). The installer is unsigned, so Windows SmartScreen will warn on install; the README says so.

## Interface

- **Top bar:** controller status (connected through the dongle or wired / not found / controller off or not paired) and firmware version. If GameSir Connect is running, show a clear warning, turn off every action that touches the device, and show the last known slot data (if any) as stale. An **Open GameSir Connect** button (shown when Connect is installed: usual folder, else its uninstall record) launches it for editing remaps; it's disabled while Connect is running or an operation is in progress, and the app treats Connect as running from the moment it's launched.
- **Slot panel:** 4 cards, one per slot. Each card shows:
  - Which library profile is in the slot. The block has a 32-byte name field, but GameSir Connect doesn't use it for the C2 and it's empty, so identify the profile by comparing the slot's bytes with the library (hash). The driver defines which bytes the hash skips: for the C2, the vibration-strength bytes (`0x20–0x23`), which the controller changes by itself through a hotkey (see PROTOCOL.md §6). A difference only there shows as a "vibration differs" note, not "modified". If nothing matches, show "Unsaved / modified".
  - A short summary of the remaps (e.g. "L4→A, R4→B, Select→M").
  - A marker on the slot that's currently active.
  - Buttons: **Save as…** (saves the slot to the library under a name) and **Load profile…** (choose from the library).
- **Library panel:** list of saved profiles with name, notes and remap summary. Rename, duplicate, delete, and import/export the files. Assign a profile to a slot by dragging it onto a slot card, or by clicking it and then clicking a slot.
- **Loading flow:** before anything is written, show what will change (old remap summary → new). Then confirm, write with a progress indicator, read the slot back to verify, and report success or failure. Back up the slot's previous contents automatically (`<library>/backups/slot<N>-<timestamp>.json`), and keep a "Restore previous" option for the last change. "Restore previous" survives app restarts: it uses the newest backup for that slot.
- Show remaps in plain button names (A/B/X/Y, LB/RB, LT/RT, back buttons L4/R4, keyboard keys), not internal codes like CRO/CIR/FL1/KB_LCTRL. The mapping list is in the app's code and in `vuex.json` (`MappingList`, `CanMappingKeys`).

## Button tester

A **Test buttons** dialog (top bar, added 2026-12-13) shows what the controller sends to the PC, to check a mapping's effect: gamepad buttons, sticks and triggers (browser Gamepad API, i.e. XInput, the way games see it), keys held, mouse buttons/wheel/movement, and an event log. It sends nothing to the controller, and the app pauses all controller reads while it's open (any command suspends Shift, PROTOCOL.md §7), then reads once on close. It captures keys and clicks so a mapped Esc, Tab or click doesn't act on the app; only its close button closes it. For reference it lists the last-read active slot's remaps and, if that slot uses Shift, the Shift layer.

## Updates

Installed copies update themselves from the GitHub releases (`electron-updater`, decided 2026-12-13): check on launch only (decided 2026-12-13: no periodic re-check while open), plus a manual "Check for updates" in Settings; download in the background, then offer **Restart to update** in the top bar (and in Settings, with the version and "Check for updates"). An ignored update installs when the app quits. Restarting goes through the operation queue, so it never cuts a controller write short. Development runs never update. Updates aren't code-signed; electron-updater checks each download against the SHA-512 in the release's `latest.yml`. Each release must therefore upload `latest.yml` and the `.blockmap` alongside the installer.

## Shift layers

The controller has **one** Shift layer, shared by all 4 slots (PROTOCOL.md §7). A slot uses it when one of its buttons is mapped to Shift: while that button is held, the whole Shift layer replaces the slot (buttons the Shift layer doesn't remap act as themselves, **not** as the slot's remaps). GameSir Connect treats this layer as global. This app treats it as **part of a profile**, because a Shift setup only makes sense for the game it was made for.

- **A profile owns its Shift layer.** Saving a slot that uses Shift stores the controller's current Shift layer in the profile (`blocks.shift`). A profile whose slot doesn't use Shift has no Shift layer.
- **No merging, ever.** The Shift layer on the controller is always exactly one profile's Shift layer (or one nobody saved). Combining layers would give a game Shift actions it was never set up for.
- **Loading is deliberate.** Loading a profile that has a Shift layer shows an explicit choice in the load dialog: "Also load its Shift layer" (on by default, because the profile was saved with it), with a preview of the Shift remaps it brings. If another slot also uses Shift, the dialog names it and says that slot's Shift button will do this profile's Shift actions while this layer is loaded.
- **Shift card.** Next to the slot cards, a "Shift layer" card shows whose Shift layer is on the controller (matched by hash against the library's profiles; otherwise "Unsaved / modified"), its remap summary, and which slots use Shift. Drop a profile on it, or click a profile then the card, to load only that profile's Shift layer ("hot-swap"). Profiles without a Shift layer can't be dropped there. Same flow as a slot: preview, confirm, back up, write, read back and compare. "Restore previous" works the same way (`<library>/backups/shift-<timestamp>.json`).
- **Slot cards say when Shift doesn't fit.** A slot that uses Shift and matches a library profile shows a note when the loaded Shift layer isn't that profile's ("Shift layer: Game A's").
- A loaded Shift layer takes effect immediately (no slot switch needed) and survives a power cycle (proven 2026-12-13).
- **Auto-swap (user request, 2026-12-13): built, but locked off.** The request: a switch, off by default, with a tooltip explaining what it does and its effects. When on, the app would watch the active slot and load that slot's profile's Shift layer whenever the slot changes. Hardware tests showed that any command the app sends puts the controller in "app" mode, which suspends Shift: checking every 2 s made about half of Shift presses fail, and with no commands the controller never reports slot changes (PROTOCOL.md §7). **Decided (user, 2026-12-13): keep it simple.** Shift layers are swapped by hand from the Shift card. The auto-swap switch is **hidden from the UI** (Shift card and Settings) because it can't work, and the service refuses to turn it on. The code stays behind a dev override (`GSCCA_EXPERIMENTAL_AUTO_SHIFT=1`, which also shows the switch; debug log `GSCCA_DEBUG_AUTO=1`). See "Future ideas".
- CLI: `load-shift <name>` loads a profile's Shift layer; `restore shift` puts back the previous one.

**Unload (added 2026-12-14).** The Shift card's ⋯ menu has **Unload Shift layer…** (CLI `gscca unload-shift`): it writes an *empty* Shift layer, made by the driver from the current one with every button/trigger remap, turbo, toggle and macro switched off and L4/R4 mapped to themselves (what Connect shows as "no remaps"); stick, trigger-feel and gyro bytes are kept. Holding Shift then gives plain gamepad input. Backed up first like any write, so **Restore previous** undoes it.

## Future ideas (not planned yet)

Possible ways to get automatic Shift swapping without breaking Shift (PROTOCOL.md §7 "App mode"). Each needs a decision and hardware testing first.
- **Check only while the controller is idle.** Watch the gamepad through XInput (harmless) and ask for the active slot only after a few seconds with no input. The remaining risk is a Shift press right after a check.
- **Swap by game.** Link profiles to games; when a game's process starts, load its profile and Shift layer. This doesn't touch the controller during play, but it's a different feature from switching slots on the controller.



- Tailwind CSS + shadcn/ui (Radix-based components copied into the project) for dialogs, dropdowns, toasts, tooltips, cards and badges. `dnd-kit` for drag-and-drop between the library and the slot cards.
- Theme follows the Windows light/dark setting (via Electron `nativeTheme`), with a manual override in settings. Dark mode is the priority if time is short.
- Normal Windows title bar (no custom frame).
- Compact, clean utility look: the slot cards should all be visible at once without scrolling at a ~1000×700 window size. Use one accent color and clear status colors (connected / warning / error / untested).
- Show controller buttons as small key-cap style badges (e.g. [L4] → [A]) in remap summaries.

## Environment

- Windows x64. System Node is v26 (used only for tooling such as npm, electron-vite and asar extraction; the CLI and app run on Electron's Node). No MSVC build tools, so native modules must come from prebuilt binaries.
- Controller: GameSir Cyclone 2 (internal model code "C2"), firmware 3.4.6. Usually connected through its **2.4 GHz wireless dongle**, which is also how GameSir Connect configures it.
- GameSir Connect is installed at `C:\Program Files (x86)\GameSir Connect\`. It's an Electron app:
  - JS code: `resources\app.asar` (main process: `dist\electron\main.js`, minified)
  - Native libraries: `resources\dfu\` (`sapjoyuniapis_*`). The log mentions `SAPJoyUni_Create` and a local "Device check thread" on 127.0.0.1. Find out whether profile reads and writes go straight over HID from JS or through one of these native libraries or a local service. If they go through a native library, report back before going further. Note: these DLLs are 32-bit (`_x86`), so a 64-bit Electron app could not load them directly. The `t4n2` name suggests they belong to other models and that the C2 uses `proxyC2` in JS, but this must be confirmed.
- App data: `%APPDATA%\gamesir_connect\`
  - `vuex.json`: the app's saved state. `state.AppModel.Devices[0]` has `profile1`–`profile4`, `profileShift` and `profileLight`. Each profile has `KeyProfiles`, `Sticks`, `Motion`, `BasicInfo` and `_RawProfile` (the controller's own field layout). **This is only a cache.** The app reloads it from the controller every time it connects, so editing it does nothing. It's useful for checking that reads are correct.
  - `logs\main.log`: detailed protocol logging. This is the best guide to how the protocol works.

## What the logs already show

- Device path used for configuration: `HID#VID_3537&PID_100B&MI_01&Col04#...`. That's the dongle's configuration channel (interface 1, collection 4), separate from the normal gamepad input.
- When the app connects, it reads the slots from the controller: log lines `loadProfile`, `ReadProfileComplete <bytes>` (the `[Recv]` line shows only the first 64 bytes and is corrupted by a logging bug, but a second `[debug] ReadProfileComplete` line logs the **whole block** correctly; see PROTOCOL.md §8), `ReadCurrentProfileAck` and `RefreshProfileAck 10,11,20,0,4,1,...`
- An edit writes **only the bytes that changed**: `WriteProfile(Index: <1-4|Light>, Offset: <hex>, Length: <n>) - <bytes>`. Examples:
  - Remapping a back button in slot 2: `Index 2, Offset 0xb3, Length 1` and `Index 2, Offset 0x152, Length 1`, logged next to `setKeyProfile {keyName: "FL1"/"FR1", mapKeys: ["KB_LCTRL"/"KB_RCTRL"]}`
  - A stick-curve change in slot 1: `Offset 0x1f1` and `0x20d`, 20–22 bytes
  - Lighting: `Index Light, Offset 0x00/0x04, Length 1`
- Other function names worth searching for in the code: `proxyC2`, `commanderProxy`, `reqSwitchProfile`, `setProfileByProperty`, `setKeyProfile`, `newProfileBytes`, `ProfileChanged`, `ProfileNumberChanged`.
- So each slot is a fixed-size binary block that can be written at any offset. Find the block size, the packet layout (report ID, command bytes, how data is split into chunks, any checksum) and whether a "commit/save" command is needed after writing.
- Decide whether saved profiles should include the Shift layer (`profileShift`) and lighting (`profileLight`), or only slots 1–4, and explain the choice in `PROTOCOL.md`. **Decided (PROTOCOL.md §7, revised 2026-12-13):** a profile holds its 680-byte slot block, plus its own Shift layer when the slot uses Shift (see "Shift layers" below). Light is excluded and only captured in full backups.
- **Survey result (PROTOCOL.md §9):** none of the other named models shares the C2 protocol (three are DLL-based, and Tegenaria Lite has no onboard profiles), so no read-only "untested" drivers are planned for now.

## Plan (one step at a time, and stop after each one so I can check)

The detailed checklist is in PLAN.md. In summary:

1. **Reverse engineering, read-only.** Extract a _copy_ of `app.asar` into a working folder outside the repo (`d:\webapps\gamesir-re\`, using `npx @electron/asar extract`). Never modify anything under Program Files. Find the HID protocol code for C2: how to open the device, how to read a slot, how to write a slot, and how JSON is turned into bytes and back. Write up what you find in `PROTOCOL.md` before writing any tool code. Also include a short **model survey**: for each model GameSir Connect supports, list its VID/PID, which code module or native library it uses (logs show separate paths such as `proxyC2`, `[T3P]`, `[T4N2]` and per-model `sapjoyuniapis_*` libraries), and whether it appears to share the Cyclone 2's protocol. Don't build drivers for other models at this step. Also find out which processes GameSir Connect leaves running after its window closes, and how the block layout decodes into remaps.
2. **Read path (CLI).** Write the driver interface, the Cyclone 2 driver (`detect`, `listBlocks`, `getInfo`, `getActiveSlot`, `readBlock`, `decode`), the GameSir Connect process check, plus CLI `list` and `save`. **All read-side protocol work happens here**, including firmware version, active slot, connection state and decoding. With GameSir Connect **closed**, save all 4 slots. Then open GameSir Connect, which re-reads the slots, and verify two ways:
   - **Decoded fields** match `_RawProfile` (and `KeyProfiles`) in the refreshed `vuex.json`. `vuex.json` stores parsed fields, not raw bytes, so this is a field-by-field comparison.
   - **Raw bytes** match the `[debug] ReadProfileComplete` lines in `main.log`, which log the **entire** block, so this is a full byte-for-byte comparison. Never use the `[Recv]` lines as byte data: they're corrupted.
   - `vuex.json` only contains device data **while GameSir Connect is running** with the controller connected (it's emptied on exit), so it is read while Connect is open.
3. **Write path (CLI), carefully.** `writeRange`, diffing, backups and `load` / `diff` / "restore previous". **All write-side protocol work happens here.**
   - Before every write, automatically back up the current slot.
   - Never send DFU, firmware or reset commands. Only send the same profile-write command the app uses. The transport enforces an **allowlist** of commands (`0x04` read, `0x09` firmware, `0x0B` active slot, `0xF2` heartbeat, `0x03` write) **and** bounds every write (`idx` 1–4 and, since 2026-12-13, Shift `5`; never Light; `offset + len ≤ 680`), because the same write command at a larger offset sets the device ID (PROTOCOL.md §3).
   - Check that writes survive a controller power cycle (there's no commit command).
   - Read the slot back after writing and confirm every byte matches.
   - First test: `diff` and a dry run that prints the packets without sending them. **Ask me before the first real write.** Use slot 4 as the test slot (it's the least important to me).
4. **Electron app.** Build the UI on the proven protocol module. No new protocol code goes in at this step; steps 2–3 provide everything the UI needs.
5. **Shift layers, polish and packaging.** Per-profile Shift layers (see "Shift layers"). Error handling (dongle unplugged, controller asleep, write interrupted part-way), the `electron-builder` installer and a short README. Wired USB support, if it's easy, comes here at the earliest.

## Constraints

- Don't touch the firmware or update files, ever.
- Refuse to open the device at all (read or write) while GameSir Connect is running, so the two don't fight over the dongle.
- Wired USB may show up under a different PID or interface. Support the dongle first and wired second if it's easy. *Done in step 5: wired (0x1053) uses the same protocol and is proven on hardware; 0x101D is assumed the same but untested.*
- Ask me before anything that writes to the controller until step 3 is proven.

## How to work

This file is SPEC.md, the source of truth for what to build. Work with it like this:

1. Review this spec and flag anything that looks inconsistent. Don't write code yet.
2. Propose a step-by-step build plan and save it to PLAN.md as a checklist. Wait for my approval.
3. Create a short CLAUDE.md with the standing rules for this project: the stack, conventions, instructions to read SPEC.md for requirements and PLAN.md for progress.
4. Build one PLAN.md step at a time, in small pieces I can test. After each step, tick it off in PLAN.md, note anything a future session needs to know, and commit.
5. If a design decision changes, update SPEC.md so it stays accurate.
