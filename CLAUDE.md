# GameSir Connect Companion App (gamesirconnectcompanionapp)

Windows Electron app + CLI for saving and loading GameSir controller profile slots (Cyclone 2 first).

- **Requirements:** SPEC.md (source of truth; update it when a design decision changes).
- **Progress:** PLAN.md (checklist; tick items, add notes for future sessions, commit after each step).
- **Protocol:** PROTOCOL.md (reverse-engineered Cyclone 2 HID protocol).

## Stack

- Electron + electron-vite + React + TypeScript; Tailwind + shadcn/ui; dnd-kit; electron-builder (NSIS).
- `node-hid` (prebuilt binary only: no MSVC on this machine).
- CLI runs on Electron's Node (`ELECTRON_RUN_AS_NODE=1`, via `gscca.cmd`), never system Node.

## Conventions

- All controller code lives in `src/protocol/` with **no Electron imports**. The app and CLI both use it.
- Nothing outside a model's driver is hard-coded to the Cyclone 2.
- Renderer talks to main only via the typed preload API (`contextIsolation: true`, `nodeIntegration: false`). No HTTP server, no open ports.

## Safety rules (non-negotiable)

- Never modify anything under `C:\Program Files (x86)\GameSir Connect\`. The extracted `app.asar` copy lives in `d:\webapps\gamesir-re\`, outside the repo.
- Never send DFU, firmware-update or reset commands. Only the profile read/write/info commands documented in PROTOCOL.md; the transport enforces a command allowlist and write bounds (idx 1–5, i.e. slots and Shift, never Light; offset+len ≤ block size), since the write command at a larger offset sets the device ID.
- Never open the HID device while GameSir Connect is running (enumeration is fine). Never hold the device open while idle: open → operate → close.
- Back up a block before every write; read back and verify every byte after.
- Writes were proven in step 3 (2026-12-13). During development, test writes go to **slot 4 only**; ask the user before writing any other slot. The Shift block is global: write it in tests only after the user has OK'd it, and restore it after. Real writes need `--yes`.
- Don't commit backups, dumps, profile library data or GameSir's code.

## Workflow

- One PLAN.md step at a time; stop after each for the user's review.
