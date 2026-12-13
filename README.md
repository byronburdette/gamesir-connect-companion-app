# GameSir Connect Companion App

A small Windows app (and command-line tool) that keeps a **library of named controller profiles** and puts any of them into one of your GameSir controller's four onboard slots, by drag and drop.

GameSir Connect can only hold four profiles on the controller at a time. This app is the shelf beside it: save what's in a slot under a name ("Elden Ring", "Hades"…), and load it back into any slot later. You still make and edit remaps in GameSir Connect.

> **Unofficial.** This project is not made by, affiliated with, or endorsed by GameSir. "GameSir" and "Cyclone" are their trademarks, used here only to say which hardware this works with. It talks to the controller through a protocol worked out by observation (see [PROTOCOL.md](PROTOCOL.md)). Use it at your own risk.

**Supported:** GameSir Cyclone 2 (tested with controller firmware 3.4.6, 2.4 GHz dongle firmware 1.2.1), over the 2.4 GHz dongle or a USB cable. Bluetooth is not supported. Over a cable, use one that carries data: with a charge-mostly cable Windows may report "USB device not recognized" and the controller only charges. Other models are not supported yet.

## Install

1. Download `GameSir-Connect-Companion-Setup-<version>.exe` from the [latest release](https://github.com/byronburdette/gamesir-connect-companion-app/releases/latest) and run it. (Or build it yourself: see "Building from source" below.)
2. **Windows SmartScreen will probably warn you** ("Windows protected your PC"), because the installer isn't code-signed. Click **More info**, then **Run anyway**. An installer you build on your own PC doesn't trigger this warning.
3. Choose where to install it. The installer adds a Start menu entry and a desktop shortcut.

**Updates:** from version 0.1.2 on, the app checks GitHub for a newer version when it starts and downloads it in the background. A **Restart to update** button then appears in the top bar; if you don't click it, the update installs when you close the app. You can also check from Settings. (Version 0.1.1 and earlier don't update themselves: install 0.1.2 by hand once.)

To uninstall, use **Settings → Apps** (or the Uninstall program in the install folder). Your profile library and settings are left alone.

## Using it

1. **Close GameSir Connect first.** The two apps can't talk to the controller at the same time. While Connect is running, the companion app says so and leaves the controller alone; it picks up as soon as you close Connect.
2. Turn the controller on (plug in the dongle, or connect the cable). If it's asleep, press any button to wake it.
3. Optionally choose where your **profile library** lives, in Settings (the gear, top right). Any folder works, including one that a sync app (Google Drive, OneDrive, Dropbox…) keeps in sync; profiles are plain JSON files. Until you choose, it's `%APPDATA%\gamesirconnectcompanionapp\profiles`.

Then:

- **Save** a slot: *Save as…* on a slot card, then give it a name (and optionally a game and notes).
- **Load** a profile: drag it from the library onto a slot, or click it and then click the slot, or use *Load profile…* on the slot. You see exactly what will change before anything is written.
- **Undo** a load: the slot's ⋯ menu → *Restore previous*.

### The Shift layer

The controller has **one Shift layer shared by all four slots** (it's what the buttons do while you hold the button you mapped to "Shift"). A profile you save from a slot that uses Shift keeps its own copy of the Shift layer.

Shift layers are never merged. When you load such a profile, the dialog asks whether to load its Shift layer too (ticked by default). The **Shift layer** card shows which profile's layer is on the controller right now, and you can load another profile's layer onto it at any time. Slot cards show a warning when the slot uses Shift but the controller holds a different profile's layer.

## Safety

Writing to a controller is the risky part, so the app is deliberately cautious:

- **Backup before every write.** Before changing a slot or the Shift layer, the app saves its current contents to `backups/` inside your library folder.
- **Verify after every write.** It then reads the whole block back and checks every byte. If anything differs, or the write is interrupted (dongle unplugged, controller asleep), you're told, and offered **Try again** or **Put back previous contents**.
- **Only profile data is ever written.** The app sends a fixed, small set of commands (read profile, write profile, read device info). It never sends firmware-update or reset commands, never writes the lighting block, and refuses any write outside a profile block.
- **Only changed bytes are written**, and nothing is written at all if the slot already holds that profile.
- **It never holds the controller open.** It connects, does one job and disconnects, so GameSir Connect and games aren't blocked.

## Command line (`gscca`)

Everything the app does is also available from a terminal. In an installed copy, `gscca.cmd` is in the install folder (usually `%LOCALAPPDATA%\Programs\GameSir Connect Companion`); add that folder to your `PATH` to run it from anywhere.

```text
gscca list                         controller status, each slot's remaps, matching profiles
gscca save 2 "Elden Ring" --game "Elden Ring"
gscca diff "Hades" 3               what loading would change
gscca load "Hades" 3 --yes         load (writes need --yes; add --shift or --no-shift
                                   when the profile has its own Shift layer)
gscca load-shift "Hades" --yes     load only that profile's Shift layer
gscca restore 3 --yes              put back what the last load replaced
gscca backups                      list backups
gscca library set "D:\Profiles"    choose the library folder (--copy brings profiles along)
gscca help                         everything else
```

Without `--yes`, a load only shows the plan. Add `--json` for machine-readable output.

## Where things are stored

- **Profile library:** the folder you chose (default `%APPDATA%\gamesirconnectcompanionapp\profiles`). One `.json` file per profile, plus `backups/`.
- **Settings:** `%APPDATA%\gamesirconnectcompanionapp\settings.json`.

## Building from source

Needs Node.js 22+ and npm. No C++ build tools are needed (the HID library ships prebuilt).

```bash
npm install
npx install-electron     # fetch Electron's binary if npm skipped install scripts
npm run dev              # run the app with hot reload
npm run build            # build the app and the CLI into out/
gscca.cmd selftest       # offline checks, no controller needed
npm run dist             # build the Windows installer into release/
```

The CLI always runs on Electron's bundled Node (`gscca.cmd` sets `ELECTRON_RUN_AS_NODE=1`), so the app and the CLI share one native HID binary.

Project docs: [SPEC.md](SPEC.md) (what it does and why), [PLAN.md](PLAN.md) (progress), [PROTOCOL.md](PROTOCOL.md) (the controller protocol).
