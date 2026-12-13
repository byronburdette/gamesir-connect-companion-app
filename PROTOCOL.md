# PROTOCOL.md: GameSir Cyclone 2 configuration protocol

Reverse-engineered from GameSir Connect **1.16.5** (`resources\app.asar`, extracted read-only to `d:\webapps\gamesir-re\`), and checked against `%APPDATA%\gamesir_connect\logs\main.log`. The controller is a Cyclone 2 on firmware 3.4.6, through its 2.4 GHz dongle.

Code references are to the pretty-printed bundle `d:\webapps\gamesir-re\pretty\main.js`, which is minified, so names like `ou` and `ps` are meaningless.

## 1. Transport: plain HID from JS, no DLL, no service

- The C2 is handled by the JS class `proxyC2` (`ou`, main.js:14076), which uses **`node-hid` 2.2.0 directly** (`new HID.HID(path)`, `device.write(array)`, `device.on("data")`).
- The `sapjoyuniapis_*` DLLs (loaded through `ffi-napi`) belong to other models (§9). GameSir Connect loads them at startup whatever device is connected; that's why `[T3P]` and `[T4N2]` lines appear in every log.
- The "Device check thread" on `127.0.0.1` is a **UDP log listener on port 9600** that collects log output from the "ZW" DLL (main.js:41158). It is not part of the profile protocol.
- **Conclusion: our app can talk to the C2 with plain `node-hid`. Nothing native is needed beyond node-hid itself.**

## 2. Device identification

| Mode | VID | PID | Notes |
|---|---|---|---|
| Wireless (dongle) | 0x3537 | **0x100B** | yours; seen in logs |
| Wireless (dongle) | 0x3537 | 0x102A | other dongle firmware |
| Wired | 0x3537 | **0x1053** | "C2 ADC" variant; seen in your logs |
| Wired | 0x3537 | 0x101D | original C2 |
| Dongle, **controller off/asleep** | 0x3537 | **0x0575** | single interface, `0xFFF0` on Col03, bcdDevice = dongle fw (0x0121 → 1.2.1). Not in Connect's table; nothing to read. |

- Open the HID collection with **usage page `0xFFF0`** (vendor-defined). On Windows that is `...&MI_01&Col04#...`, the same for wired and dongle.
- **The dongle changes USB identity with the controller's state.** Connect's log shows `3537/0575` ("USB Input Device") ↔ `3537/100B` ("USB Composite Device") re-enumerations that line up with the controller waking and sleeping (e.g. 10:05 → 0575 after about 10 min idle, back to 100B at 11:49), not with Connect starting. So "dongle present, controller off" is detected **by enumeration alone**.
- Match on VID + PID + `usagePage === 0xFFF0`. Do **not** match on the `Col04` path text.
- **Wired works with the same packets (proven 2026-12-13):** on 0x1053 the same usage page and commands read every block and wrote slot 4 (load + restore, all bytes verified). No dongle firmware is reported over a cable. The controller exposes an Xbox 360 (XInput) interface plus the HID collections. A poor cable gave "Device Descriptor Request Failed" and dropped the device 3 s after it appeared (a write then fails with Windows error 0x3E3); another cable worked at once.
- GameSir Connect is a single-instance Electron app that **quits when its window closes** (no tray icon). The process to check for is `GameSir Connect.exe`.

## 3. Packets

All reports are **64 bytes including the report ID**. node-hid on Windows: `write([reportId, ...63 bytes])`, and `data` events include the report ID as byte 0. Short commands are zero-padded.

- **Output (host → controller): report ID `0x0F`.** `[0x0F, cmd, ...args]`
- **Input (controller → host): report ID `0x10`.** `[0x10, cmd, ...]`
- The same handle also receives **gamepad state reports with ID `0x12`**, about once per input change. Ignore them.

### Commands used

| cmd | Direction | Name | Packet | Our use |
|---|---|---|---|---|
| `0x04` | out | ReadProfile | `0F 04 idx offHi offLo len` (len ≤ 58) | read |
| `0x05` | in | ReadProfileAck | `10 05 idx offHi offLo len data[len]` | read |
| `0x03` | out | WriteProfile | `0F 03 idx offHi offLo len data[len]` (len ≤ 58) | **write (step 3)** |
| `0x06` | in | Ack | `10 06 00 …` (seen on hardware); `10 06 01 …` = busy (per Connect's code, not seen yet) | write |
| `0x09` | out | ReadFirmwareVersion | `0F 09` | info |
| `0x0A` | in | ReadFirmwareVersionAck | ASCII digits interleaved with zeros: bytes 4–8 = controller fw, 12–16 = dongle fw. Real reply: `10 0a 30 00 33 00 34 00 36 00 30 00 31 00 32 00 31` → 3.4.6 / 1.2.1 | info |
| `0x0B` | out | ReadCurrentProfile | `0F 0B` | info |
| `0x0C` | in | ReadCurrentProfileAck | byte 2 = active slot (0 → treat as 1; 5 = Shift) | info |
| `0xF2` | out | HeartBeat | `0F F2 00` (sent once on open, then every 1 s by Connect) | open |
| `0x0F` | in | ProfileChanged | unsolicited: `10 0F idx offHi offLo lenHi lenLo`; idx `0x30` = active slot changed | ignore / refresh hint |

- **Indices:** slots `1`–`4`, Shift = `5`, Light = `0x20` (32). Active-slot pseudo-index = `0x30`.
- **Chunking:** 58 bytes of data per packet (64 − 6 header bytes). A 680-byte block takes 12 reads (11 × 58 + 42).
- **Flow control (Connect's queue, main.js:13784):** one packet in flight at a time. Any non-gamepad reply counts as the ack. A busy ack (`06` with byte 2 = 1) means wait. Connect resends after 200 ms without a reply and gives up after 10 sends. We do the same, but **match replies strictly**: the cmd byte must be the expected ack, and for reads idx/offset/len must echo the request.
- **No commit command.** Connect never sends `EnterProfileConfig` (`0x01`), `ExitProfileConfig` (`0x02`) or `WriteProfileToEEPRom` (`0x08`) for the C2. A `0x03` write followed by its ack is the whole transaction. *Whether writes survive a power cycle is checked in step 3* (power-cycle, then read back).
- **No checksum** anywhere in the packets or the block.

### Commands we must never send

- **Allowlist, not denylist.** The transport only sends `0x04`, `0x09`, `0x0B`, `0xF2`, and (from step 3) `0x03`. Everything else is refused.
- For reference, the dangerous ones are: `0xFC` enter upgrade/DFU, `0xF0` download, `0x17` (`0F 17 55 88`) quick update, `0xFD` calibration, `0x12` WriteEEPRom, `0x08` WriteProfileToEEPRom, `0x07` SwitchProfile, `0x0D` set light, `0x16` macro record, `0x20` vibration.
- ⚠️ **`0x03` alone is not safe.** Connect's `getSetDeviceIdCommand` writes the device ID with `0F 03 idx 03 9E …`, which is the profile-write command at **offset 0x39E (926), beyond the 680-byte block**. So the transport also enforces:
  - `idx ∈ {1,2,3,4,5}` (slots and Shift; Shift enabled 2026-12-13, §7). Never Light `0x20`.
  - `offset + len ≤ blockSize(idx)` and `1 ≤ len ≤ 58`

## 4. Read and write sequences (as Connect does them)

**Read all** (on connect, main.js:14314): heartbeat → read slots 1, 2, 3, 4, 5, 0x20 in 58-byte chunks → read firmware → read current profile. A block is complete when `offset + len == blockSize` (680, or 635 for Light).

**Write** (main.js:14465): build the new 680 bytes → `bytesDiff` against the cached copy → write **one contiguous range** from the first to the last changed byte, in 58-byte chunks, each waiting for an `06` ack. Examples from the log:
- `WriteProfile(Index: 1, Offset: 0xa5, Length: 2) - 0c,00`: Menu (`Sta`) → Y
- `Index 2, Offset 0xb3 / 0x152, Length 1`: L4 / R4 remap (map value 1 of FL1/FR1)

**Our load:** read the current block → diff against the library bytes → write the changed range(s) → re-read the whole block → compare all 680 bytes.

## 5. Slot block layout (680 bytes, slots 1–4 and Shift)

All values are single bytes. No multi-byte integers except the macro times (hi/lo).

| Offset | Size | Field |
|---|---|---|
| `0x000` | 32 | **ProfileName**, UTF-8, zero-padded. Empty on your C2; Connect doesn't offer renaming for the C2 (the G7 Pro does). |
| `0x020` | 32 | Fun_Data: `+0..3` motor L/R/LT/RT (0/25/50/75/100), `+4` audio_en, `+5` volume, `+6` mixer, `+7` mic_mute, `+8` mic_sens, `+9` shift_en, `+10` shift_value (**not** the Shift layer: Connect reads `shift_en && shift_value == 1` as "swap left stick and D-pad", §7), `+11` dpad diagonal lock, `+12` xinput ABXY swap, `+13` switch ABXY swap, `+14` report rate, `+15..31` reserved |
| `0x040` | 16 × 7 | Buttons, in order: Up, Down, Left, Right, LB, RB, LSB, RSB, A, B, X, Y, Home, View, Menu, Capture. Each is `turbo_en, turbo_speed, map_en, map1, map2, map3, toggle_en`. |
| `0x0B0` | 159 | L4 (`FL1`): the same 7 bytes, then macro: `status(bit0 en, bit1 press-to-trigger, bit2 cycle), cycleHi, cycleLo, step_num`, then 30 steps × `key, holdHi, holdLo, delayHi, delayLo` (the last step has no delay) |
| `0x14F` | 159 | R4 (`FR1`): same as L4 |
| `0x1EE` | 28 | LT: `turbo_en, turbo_speed, dead[5], map_en, map1..3, toggle_en, quick_trigger[3], linear/curve[13]` |
| `0x20A` | 28 | RT: same as LT |
| `0x226` | 32 | Left stick: `stick_en, square, dead[5], linear[13], stick-map[12]` |
| `0x246` | 32 | Right stick: same |
| `0x266` | 33 | Gyro Aim: `status, quick_key, active_axis, dead[5], linear[13], map[12]` |
| `0x287` | 33 | Gyro Tilt: same → ends at `0x2A8` = **680** ✓ |

A **remap** is `map_en = 1` with up to 3 output codes in `map1..3` (a combo). Code `255` = disabled. The Light block (635 bytes, index 0x20) is treated as opaque.

**Checked against real data:** decoding the blocks logged in `main.log` gives slot 1 L4→A, R4→B; slot 2 L4→LCtrl, R4→RCtrl (the spec's example); slot 3 View→M, Menu→Esc. The offsets match every `WriteProfile` line in the log.

### Output codes (byte → internal code → display name)

| Bytes | Meaning |
|---|---|
| 1–20 | Up, Down, Left, Right, LB(L1), RB(R1), LSB(L3), RSB(R3), A(CRO), B(CIR), X(SQU), Y(TRI), Home(PS), View(Sel), Menu(Sta), Capture(Camera), L4(FL1), R4(FR1), LT(L2), RT(R2) |
| 21–28 | Left stick Up/Down/Left/Right, right stick Up/Down/Left/Right |
| 50–155 | Keyboard: 50 Esc, 51–62 F1–F12, 63 \`, 64–73 1–0, 74 −, 75 =, 76 Backspace, 77 Tab, 78–87 Q…P, 88 [, 89 ], 90 \\, 91 CapsLock, 92–100 A…L, 101 ;, 102 ', 103 Enter, 104 LShift, 105–111 Z…M, 112 `,`, 113 `.`, 114 /, 115 RShift, 116 LCtrl, 117 Win, 118 LAlt, 119 Space, 120 RAlt, 121 RCtrl, 122–127 Ins/Home/PgUp/Del/End/PgDn, 128–131 arrows, 132–148 numpad, 149–152 media play/stop/next/prev, 153–155 Vol+/Vol−/Mute |
| 200–206 | Mouse: left, middle, right, button 5 (203), button 4 (204), wheel up, wheel down |
| 230 / 231 / 255 | Mute / Shift / Disabled (NC) |

The complete table (`ko` / `To`, main.js:12541–13092) and display names (`Bv`, main.js:38346: `L1→LB`, `FL1→L4`, `Sel→View`, `Sta→Menu`, `Camera→Capture`, …) go into the C2 driver in step 2.

## 6. Hash matching and volatile bytes

- The block has **no slot index, counter or checksum**, so the same profile in two slots produces identical bytes.
- ⚠️ **The controller changes slot bytes by itself.** Unsolicited `ProfileChanged` reports in the log show `profileNum 1, offset 0x0020, length 4`: the vibration motor bytes changed by an on-controller hotkey. Your slot 1 has motors at 25 while the others are at 75. Changing vibration on the controller therefore makes a slot "Unsaved / modified".
- **Decided (approved by the user):** the identity hash skips `0x020–0x023` (motor strength), and the slot card shows a small "vibration differs" note instead. A load still writes all 680 bytes, motors included.

## 7. Shift and Light: what goes into a saved profile

- **Shift (index 5)** is one global 680-byte layer, same layout as a slot, shared by all slots.
- **How a slot uses it:** one of the slot's buttons is mapped to `231` (Shift) in its map module. Holding that button switches to the Shift block; releasing it switches back. Connect's "Shift layer settings" dialog is how that mapping is made. The Fun_Data `shift_en` / `shift_value` bytes are unrelated: Connect's UI reads them as "swap left stick and D-pad" (`swapLS2DPad = shiftEnable && shiftValue == 1`). My first notes had that wrong.
- **Light (index 0x20)** is one global 635-byte block (RGB/animation), unrelated to the slots.

**Proven on hardware (2026-12-13)**, with slot 4 set to L4→Shift and View→K, the Shift block holding A→Z, and keys and XInput recorded by a test window:

| Input on slot 4 | Result | Meaning |
|---|---|---|
| View | key K | slot remap |
| hold L4 + A | key Z | Shift layer active while L4 is held |
| hold L4 + View | gamepad View (not K) | **no fallback**: the Shift layer fully replaces the slot; unmapped buttons act as themselves |
| hold L4 + LB | gamepad LB | |
| A (L4 released) | gamepad A | |
| after writing A→X into the Shift block: hold L4 + A | key X | a Shift write takes effect **immediately**, with no slot re-select |
| after a power cycle | the Shift block still has A→X | Shift writes persist like slot writes |

Then the Shift block and slot 4 were restored from their backups and verified.

**"App mode" suspends Shift (proven 2026-12-13, auto-swap experiments).** Slot 4 had its own Shift layer loaded (L4+A → X); presses were recorded with timestamps while a test app talked to the controller in different ways:

| What the app did on the config channel | L4 held + A pressed, but no X (Shift failed) |
|---|---|
| Nothing (channel closed) | 0 of 23 |
| Open + close every 2 s, **no packets** | 0 of 17 |
| Held open continuously, no packets | 0 of 10 |
| Every 2 s: heartbeat `0F F2 00` + active-slot query `0F 0B` | 13 of ~27 |
| Every 2 s: `0F 0B` only | 11 of 15 |
| Heartbeat every 1 s (what GameSir Connect does while its window is focused) | 10 of 10 |

- So any command puts the controller in an "app connected" mode for a moment, and **Shift is suspended in that mode**. Opening the channel is harmless. (Connect only heartbeats while its window is focused, presumably for this reason.)
- **Slot-change notification:** while the controller is in app mode, switching slots makes it send `10 0F 30 00 00 00 01` unprompted (3 times per switch; `0x30` = the active-slot pseudo-index, offset 0, length 1). It does **not** say which slot; Connect answers it with `0F 0B`. Other `10 0F` reports (`profileNum`, offset, length) announce on-controller edits such as the vibration hotkey.
- With **no** commands sent, the channel stays silent: no notifications and no `0x12` input reports at all (a 2-minute passive recording while slots were switched captured 0 reports).
- **Consequence:** the app can't watch the active slot without suspending Shift, so automatic Shift swapping on slot change is locked off (SPEC.md "Shift layers"). Normal app use (refresh, save, load) also suspends Shift briefly, which doesn't matter while configuring.

**Decision (approved by the user, revised 2026-12-13; details in SPEC.md "Shift layers"):**
- A profile holds its 680-byte slot block, plus **its own Shift layer** (`blocks.shift`) when the slot maps a button to Shift.
- **No merging.** The controller's Shift layer is always exactly one profile's Shift layer. Loading it is an explicit choice: in the load dialog, or by dropping a profile on the Shift card (hot-swap).
- Light is **excluded** (global and cosmetic); it is captured only in full backups.

**Reasoning:** a Shift setup belongs to the game it was made for. Merging layers would give a game Shift actions it never had, which makes the controls impossible to reason about.

## 8. Verification sources for step 2

- **`main.log` logs whole blocks.** Each read has a second line, `[debug] ReadProfileComplete xx,xx,…`, with all **680 bytes** in hex (635 for Light). The spec assumed only 64, so step 2 can compare **entire blocks byte for byte**.
- ⚠️ **The `[Recv] …` lines are corrupted by a logging bug.** `formatByteToStr` calls `Buffer.map()`, which turns each hex string back into a byte: hex values containing a–f become `0`, and the others print their hex digits as decimal. Never use `[Recv]` lines as byte data; at most use them for the block index, which survives for 1–5.
- **`vuex.json` only has devices while Connect is running** with the controller connected (`Devices` is `[]` now). So the step 2 check reads `vuex.json` while Connect is open (read-only), then compares `_RawProfile` field by field against our decoder output.

## 9. Model survey

| Model (code) | Config PIDs (VID 0x3537) | Code path | Shares C2 protocol? |
|---|---|---|---|
| **Cyclone 2 (C2)** | 0x100B, 0x102A wireless; 0x101D, 0x1053 wired | JS `proxyC2` + node-hid | — |
| Tarantula Pro (T3Pro) | 0x103E wireless, 0x1050 wired | `proxyT3Pro`, `HandleByDll` → `sapjoyuniapis_x86_v1.0.16.dll` (`[T3P]` logs) | **No**: DLL-based |
| Nova Pro (T4NPro) | 0x103E wireless, 0x100E wired | `proxyT4NPro`, `HandleByDll` → same v1.0.16 DLL | **No**: DLL-based |
| Super Nova | not found as a separate model in 1.16.5; probably the "NovaPro" entry (T4NPro) | — | **No** |
| Tegenaria Lite (T3Lite) | 0x1093 wired | JS `proxyT3Lite`, node-hid, but **no onboard profiles** (only reads gamepad state; firmware from USB bcdDevice) | **No**: nothing to save |
| Nova 2 Lite (T4N2) | 0x1098 wireless, 0x100F wired | `proxyT4N2`, `HandleByDll` → `sapjoyuniapis_t4n2_x86_v2608251.dll` (`[T4N2]` logs) | **No**: DLL-based |
| *Also in the table:* Tarantula CE (T3CE), G7 Pro 8K, K2 8K, … | various | separate JS proxies with **the same packet framing** (`0x0F` / `0x10`) but **different block sizes and layouts** (e.g. 1935-byte blocks) | **Same family, different layout.** Out of scope. |

**Outcome:** none of the models named in the spec shares the C2 protocol. The three DLL-based ones would need the 32-bit DLLs, which a 64-bit Electron app can't load directly. **No read-only "untested" drivers are planned.** The driver interface still allows it: the JS "same family" models (T3CE, G7 Pro…) would be the realistic next drivers.

## 10. Open questions, settled on hardware in steps 2–3

1. ~~What does reading look like when the controller is off?~~ **Answered:** the dongle re-enumerates as PID 0x0575, so nothing is opened at all (§2). Still to see on hardware: what happens if the controller goes to sleep *during* a read (expected: a TIMEOUT error).
2. Is the heartbeat needed for short sessions? We send one on open, as Connect does, and reads work. Not tested without it, and there's no reason to drop it.
3. ~~Do writes persist across a power cycle with no commit command?~~ **Yes.** Proven in step 3: write → power off/on → read back identical, and GameSir Connect read the same bytes.
4. ~~Firmware version reply byte positions~~ **Confirmed** on hardware (§3).

**Step 2 hardware result (2026-12-13):** reads work exactly as documented. Gamepad reports (`0x12`) arrive between replies and are skipped. All 6 blocks matched GameSir Connect's own reads byte for byte, and the decoder matched `vuex.json` field for field.
