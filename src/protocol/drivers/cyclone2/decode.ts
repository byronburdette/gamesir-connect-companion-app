// Read-only decoder for the Cyclone 2's 680-byte slot block (PROTOCOL.md §5).
// The raw structure deliberately mirrors GameSir Connect's `_RawProfile` (field names, order, and
// quirks such as the shorter last macro step) so it can be compared with vuex.json in step 2.

import type { DecodedBlock, Remap } from '../../types'
import { BUTTON_NAMES, codeForValue } from './keycodes'

export const SLOT_SIZE = 680
export const LIGHT_SIZE = 635

/** Buttons with a 7-byte mapping record, in block order (offset 0x40). */
export const BUTTONS_7 = ['Up', 'Under', 'Left', 'Right', 'L1', 'R1', 'L3', 'R3', 'CRO', 'CIR', 'SQU', 'TRI', 'PS', 'Sel', 'Sta', 'Camera'] as const

export const OFFSETS = {
  name: 0x000,
  funData: 0x020,
  buttons: 0x040,
  FL1: 0x0b0,
  FR1: 0x14f,
  L2: 0x1ee,
  R2: 0x20a,
  LeftStick: 0x226,
  RightStick: 0x246,
  Aim: 0x266,
  Tilt: 0x287,
  end: 0x2a8
} as const

/** Fun_Data motor bytes, which the controller changes by itself via its vibration hotkey. */
export const MOTOR_RANGE: [number, number] = [0x020, 0x024]

class Reader {
  pos: number
  constructor(private bytes: Uint8Array, start: number) {
    this.pos = start
  }
  u8(): number {
    return this.bytes[this.pos++]
  }
  take(n: number): number[] {
    const out = Array.from(this.bytes.subarray(this.pos, this.pos + n))
    this.pos += n
    return out
  }
}

const bit = (v: number, b: number) => (v & (1 << b)) !== 0

function mapModule(r: Reader) {
  const m: Record<string, number | string> = {
    map_en: r.u8(),
    map_value1: r.u8(),
    map_value2: r.u8(),
    map_value3: r.u8()
  }
  const on = m.map_en === 1
  m.map_value1_key = on ? codeForValue(m.map_value1 as number) : ''
  m.map_value2_key = on ? codeForValue(m.map_value2 as number) : ''
  m.map_value3_key = on ? codeForValue(m.map_value3 as number) : ''
  return m
}

const deadModule = (r: Reader) => ({ dead_en: r.u8(), front_dead: r.u8(), back_dead: r.u8(), anti_front_dead: r.u8(), anti_back_dead: r.u8() })

function linearModule(r: Reader) {
  const o: Record<string, number> = { linear_module_en: r.u8(), linear_status: r.u8(), linear_data: r.u8() }
  for (let i = 1; i <= 5; i++) {
    o[`original_data${i}`] = r.u8()
    o[`target_data${i}`] = r.u8()
  }
  return o
}

const stickMapModule = (r: Reader) => ({
  map_en: r.u8(), x_flip: r.u8(), y_flip: r.u8(), axis_ratio: r.u8(), mouse_dpi: r.u8(), map_index: r.u8(),
  map_cross: r.u8(), map_up_value: r.u8(), map_down_value: r.u8(), map_left_value: r.u8(), map_right_value: r.u8(),
  map_dead_value: r.u8()
})

function backButton(r: Reader) {
  const turbo_module = { turbo_en: r.u8(), turbo_speed: r.u8() }
  const map_module = mapModule(r)
  const toggle_en = r.u8()
  const status = r.u8()
  const macro_fun = {
    marco_open_status: { marco_en: bit(status, 0), marco_key_open: bit(status, 1), marco_cycle_en: bit(status, 2) },
    marco_cycle_time_h: r.u8(),
    marco_cycle_time_l: r.u8(),
    step_num: r.u8(),
    steps: [] as Record<string, number>[]
  }
  for (let i = 0; i < 30; i++) {
    const s: Record<string, number> = { step_data: r.u8(), step_hold_time_h: r.u8(), step_hold_time_l: r.u8() }
    if (i < 29) {
      s.step_delay_time_h = r.u8()
      s.step_delay_time_l = r.u8()
    }
    macro_fun.steps.push(s)
  }
  return { turbo_module, map_module, toggle_en, macro_fun }
}

/** Decode a slot (or Shift) block into Connect's raw structure. */
export function decodeRaw(bytes: Uint8Array) {
  if (bytes.length !== SLOT_SIZE) throw new Error(`C2 slot block must be ${SLOT_SIZE} bytes, got ${bytes.length}`)
  const nameBytes = bytes.subarray(0, 32)
  const ProfileName = Buffer.from(nameBytes).toString('utf8').replace(/^[\s\0]+|[\s\0]+$/g, '')

  const f = new Reader(bytes, OFFSETS.funData)
  const Fun_Data = {
    motor_module: { left_motor_value: f.u8(), right_motor_value: f.u8(), lt_motor_value: f.u8(), rt_motor_value: f.u8() },
    audio_module: { profile_audio_en: f.u8(), audio_volume: f.u8(), audio_mixer: f.u8(), mic_mute: f.u8(), mic_sensitivity: f.u8() },
    extend_module: { shift_en: f.u8(), shift_value: f.u8(), dpad_diagonal_lock_en: f.u8(), xinput_abxy_change: f.u8(), switch_abxy_change: f.u8(), report_rates_gears: f.u8() },
    reserved_module: f.take(17)
  }

  const KeyProfiles: Record<string, unknown> = {}
  const b = new Reader(bytes, OFFSETS.buttons)
  for (const name of BUTTONS_7) {
    const turbo_module = { turbo_en: b.u8(), turbo_speed: b.u8() }
    const map_module = mapModule(b)
    KeyProfiles[name] = { turbo_module, map_module, toggle_en: b.u8() }
  }
  KeyProfiles.FL1 = backButton(new Reader(bytes, OFFSETS.FL1))
  KeyProfiles.FR1 = backButton(new Reader(bytes, OFFSETS.FR1))
  for (const name of ['L2', 'R2'] as const) {
    const t = new Reader(bytes, OFFSETS[name])
    KeyProfiles[name] = {
      turbo_module: { turbo_en: t.u8(), turbo_speed: t.u8() },
      dead_module: deadModule(t),
      map_module: mapModule(t),
      toggle_en: t.u8(),
      quick_trigger: { quick_trigger_status: t.u8(), quick_trigger_start_value: t.u8(), quick_trigger_end_value: t.u8() },
      linear_module: linearModule(t)
    }
  }

  const Sticks: Record<string, unknown> = {}
  for (const [name, off] of [['Left', OFFSETS.LeftStick], ['Right', OFFSETS.RightStick]] as const) {
    const s = new Reader(bytes, off)
    Sticks[name] = { stick_en: s.u8(), stick_square: s.u8(), dead_module: deadModule(s), linear_module: linearModule(s), map_module: stickMapModule(s) }
  }
  const Motion: Record<string, unknown> = {}
  for (const [name, off] of [['Aim', OFFSETS.Aim], ['Tilt', OFFSETS.Tilt]] as const) {
    const s = new Reader(bytes, off)
    Motion[name] = {
      sensor_profile_status: s.u8(), sensor_quick_key_value: s.u8(), active_axis: s.u8(),
      dead_module: deadModule(s), linear_module: linearModule(s), map_module: stickMapModule(s)
    }
  }
  return { ProfileName, Fun_Data, KeyProfiles, Sticks, Motion }
}

export type C2Raw = ReturnType<typeof decodeRaw>

/** Remaps and notes for summaries. Codes are internal; the UI maps them through BUTTON_NAMES. */
export function decodeSlot(bytes: Uint8Array): DecodedBlock {
  const raw = decodeRaw(bytes)
  const remaps: Remap[] = []
  const order = [...BUTTONS_7, 'FL1', 'FR1', 'L2', 'R2']
  for (const from of order) {
    const k = raw.KeyProfiles[from] as {
      turbo_module: { turbo_en: number }
      map_module: Record<string, number | string>
      toggle_en: number
      macro_fun?: { marco_open_status: { marco_en: boolean }; step_num: number }
    }
    const m = k.map_module
    const values = [m.map_value1, m.map_value2, m.map_value3] as number[]
    const remapped = m.map_en === 1
    const macro = k.macro_fun?.marco_open_status.marco_en ? k.macro_fun.step_num : 0
    const turbo = k.turbo_module.turbo_en !== 0
    const toggle = k.toggle_en !== 0
    if (!remapped && !macro && !turbo && !toggle) continue
    const disabled = remapped && values[0] === 255
    const to = remapped && !disabled ? values.filter((v) => v !== 0 && v !== 255).map((v) => codeForValue(v) || `code${v}`) : []
    // A button mapped to itself (Connect's default for L4/R4) is not a remap.
    const identity = !disabled && to.length === 1 && to[0] === from
    if (identity && !macro && !turbo && !toggle) continue
    const r: Remap = { from, to: identity ? [] : to }
    if (disabled) r.disabled = true
    if (turbo) r.turbo = true
    if (toggle) r.toggle = true
    if (macro) r.macroSteps = macro
    remaps.push(r)
  }

  const ext = raw.Fun_Data.extend_module
  const notes: string[] = []
  // A slot uses the (global) Shift layer when one of its buttons is mapped to Shift (231): holding
  // that button switches to the Shift block. Fun_Data shift_en/shift_value is NOT the Shift layer:
  // Connect reads it as "swap left stick and D-pad" (shiftEnable && shiftValue == 1).
  const shiftKeys = remaps.filter((r) => r.to.includes('Shift')).map((r) => r.from)
  const usesShift = shiftKeys.length > 0
  if (usesShift) notes.push(`Uses the Shift layer (hold ${shiftKeys.map((k) => BUTTON_NAMES[k] ?? k).join(' / ')})`)
  if (bit(ext.shift_en, 0) && ext.shift_value === 1) notes.push('Left stick and D-pad swapped')
  if (bit(ext.xinput_abxy_change, 0)) notes.push('ABXY swapped (XInput)')
  if (bit(ext.switch_abxy_change, 0)) notes.push('ABXY swapped (Switch)')
  if (bit(ext.dpad_diagonal_lock_en, 0)) notes.push('D-pad diagonal lock')
  // Stick and gyro settings are decoded into `raw` but not summarised: their "on" semantics
  // aren't verified yet, and a wrong summary is worse than none.

  return { name: raw.ProfileName, remaps, notes, usesShift, raw }
}

/**
 * An empty Shift layer (SPEC.md "Shift layers": unload). Matches a slot GameSir Connect shows as
 * having no remaps: face/shoulder/stick/D-pad/system button modules all zero; L4/R4 mapped to
 * themselves (Connect's default) with turbo, toggle and macro off; trigger turbo, remap and toggle
 * off. Everything else (name, Fun_Data, trigger dead zones/curves, sticks, gyro) is kept as is.
 */
export function emptyShiftBlock(current: Uint8Array): Uint8Array {
  if (current.length !== SLOT_SIZE) throw new Error(`Shift block must be ${SLOT_SIZE} bytes`)
  const b = new Uint8Array(current)
  BUTTONS_7.forEach((_, i) => b.fill(0, OFFSETS.buttons + i * 7, OFFSETS.buttons + (i + 1) * 7))
  for (const [name, self] of [['FL1', 17], ['FR1', 18]] as const) {
    const o = OFFSETS[name]
    b.set([0, 0, 1, self, 0, 0, 0, 0], o) // turbo off, map to itself, toggle off, macro status off
  }
  for (const name of ['L2', 'R2'] as const) {
    const o = OFFSETS[name]
    b[o] = 0 // turbo_en
    b.fill(0, o + 7, o + 11) // map_en + 3 values
    b[o + 11] = 0 // toggle_en
  }
  return b
}
