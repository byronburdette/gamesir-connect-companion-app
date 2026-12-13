// Cyclone 2 output codes (byte value ↔ internal code) and display names.
// Order and values mirror GameSir Connect 1.16.5 (see PROTOCOL.md §5). The code strings are the
// ones Connect stores in vuex.json (_RawProfile *_key fields), so verification can compare them.

/** [internal code, byte value], in Connect's lookup order (first match wins when decoding). */
export const KEY_TABLE: ReadonlyArray<readonly [string, number]> = [
  ['FL1', 17], ['FR1', 18], ['L2', 19], ['L1', 5], ['L3', 7], ['Up', 1], ['Left', 3], ['Under', 2],
  ['Right', 4], ['R2', 20], ['R1', 6], ['CIR', 10], ['CRO', 9], ['SQU', 11], ['TRI', 12], ['R3', 8],
  ['PS', 13], ['Sel', 14], ['Sta', 15], ['Camera', 16],
  ['LSUp', 21], ['LSLeft', 23], ['LSRight', 24], ['LSUnder', 22],
  ['RSUp', 25], ['RSLeft', 27], ['RSRight', 28], ['RSUnder', 26],
  ['NC', 255],
  ['KB_ESC', 50],
  ...Array.from({ length: 12 }, (_, i) => [`KB_F${i + 1}`, 51 + i] as const),
  ['KB_BACKQUOTE', 63],
  ...Array.from({ length: 9 }, (_, i) => [`KB_${i + 1}`, 64 + i] as const),
  ['KB_0', 73], ['KB_DEC', 74], ['KB_ADD', 75], ['KB_BACKSPACE', 76], ['KB_TAB', 77],
  ...[...'QWERTYUIOP'].map((c, i) => [`KB_${c}`, 78 + i] as const),
  ['KB_LBRACKETS', 88], ['KB_RBRACKETS', 89], ['KB_BACKSLASH', 90], ['KB_CAPSLOCK', 91],
  ...[...'ASDFGHJKL'].map((c, i) => [`KB_${c}`, 92 + i] as const),
  ['KB_SEMI', 101], ['KB_QUOTE', 102], ['KB_ENTER', 103], ['KB_LSHIFT', 104],
  ...[...'ZXCVBNM'].map((c, i) => [`KB_${c}`, 105 + i] as const),
  ['KB_COMMA', 112], ['KB_DOT', 113], ['KB_SLASH', 114], ['KB_RSHIFT', 115], ['KB_LCTRL', 116],
  ['KB_WIN', 117], ['KB_LALT', 118], ['KB_SPACE', 119], ['KB_RALT', 120], ['KB_RCTRL', 121],
  ['KB_NUM_INSERT', 122], ['KB_NUM_HOME', 123], ['KB_NUM_PGUP', 124], ['KB_NUM_DELETE', 125],
  ['KB_NUM_END', 126], ['KB_NUM_PGDN', 127], ['KB_NUM_UP', 128], ['KB_NUM_DOWN', 129],
  ['KB_NUM_LEFT', 130], ['KB_NUM_RIGHT', 131],
  ['KB_NUM_LOCK', 132], ['KB_NUM_DIV', 133], ['KB_NUM_MUL', 134], ['KB_NUM_DEC', 135],
  ['KB_NUM_ADD', 136], ['KB_NUM_DOT', 137], ['KB_NUM_ENTER', 138],
  ...Array.from({ length: 10 }, (_, i) => [`KB_NUM_${i}`, 139 + i] as const),
  ['KB_NUM_PLAY', 149], ['KB_NUM_STOP', 150], ['KB_NUM_NEXT', 151], ['KB_NUM_PREV', 152],
  ['MS_LEFT_CLICK', 200], ['MS_MID_CLICK', 201], ['MS_RIGHT_CLICK', 202], ['MS_BUTTON4', 204],
  ['MS_BUTTON5', 203], ['MS_WHEEL_UP', 205], ['MS_WHEEL_DOWN', 206],
  ['Mute', 230], ['Shift', 231],
  ['KB_NUM_VOL_UP', 153], ['KB_NUM_VOL_DOWN', 154], ['KB_NUM_MUTE', 155]
]

const BY_VALUE = new Map<number, string>()
for (const [code, value] of KEY_TABLE) if (!BY_VALUE.has(value)) BY_VALUE.set(value, code)

/** Byte value → internal code; "" when unknown (same as Connect's getButtonKey). */
export function codeForValue(value: number): string {
  return BY_VALUE.get(value) ?? ''
}

const KEYBOARD_NAMES: Record<string, string> = {
  ESC: 'Esc', BACKQUOTE: '`', DEC: '-', ADD: '=', BACKSPACE: 'Backspace', TAB: 'Tab',
  LBRACKETS: '[', RBRACKETS: ']', BACKSLASH: '\\', CAPSLOCK: 'Caps Lock', SEMI: ';', QUOTE: "'",
  ENTER: 'Enter', LSHIFT: 'L-Shift', RSHIFT: 'R-Shift', COMMA: ',', DOT: '.', SLASH: '/',
  LCTRL: 'L-Ctrl', RCTRL: 'R-Ctrl', WIN: 'Win', LALT: 'L-Alt', RALT: 'R-Alt', SPACE: 'Space',
  NUM_INSERT: 'Insert', NUM_HOME: 'Home', NUM_PGUP: 'Page Up', NUM_DELETE: 'Delete', NUM_END: 'End',
  NUM_PGDN: 'Page Down', NUM_UP: '↑', NUM_DOWN: '↓', NUM_LEFT: '←', NUM_RIGHT: '→',
  NUM_LOCK: 'Num Lock', NUM_DIV: 'Num /', NUM_MUL: 'Num *', NUM_DEC: 'Num -', NUM_ADD: 'Num +',
  NUM_DOT: 'Num .', NUM_ENTER: 'Num Enter', NUM_PLAY: 'Play/Pause', NUM_STOP: 'Stop',
  NUM_NEXT: 'Next Track', NUM_PREV: 'Prev Track', NUM_VOL_UP: 'Vol +', NUM_VOL_DOWN: 'Vol −',
  NUM_MUTE: 'Vol Mute'
}

/** Internal code → display name. Controller names follow Connect's C2 "Mapping" table (Xbox layout). */
export const BUTTON_NAMES: Record<string, string> = {
  Up: 'D-Up', Under: 'D-Down', Left: 'D-Left', Right: 'D-Right',
  L1: 'LB', R1: 'RB', L2: 'LT', R2: 'RT', L3: 'LSB', R3: 'RSB', FL1: 'L4', FR1: 'R4',
  CRO: 'A', CIR: 'B', SQU: 'X', TRI: 'Y', PS: 'Home', Sel: 'View', Sta: 'Menu', Camera: 'Capture',
  LSUp: 'LS Up', LSUnder: 'LS Down', LSLeft: 'LS Left', LSRight: 'LS Right',
  RSUp: 'RS Up', RSUnder: 'RS Down', RSLeft: 'RS Left', RSRight: 'RS Right',
  NC: 'Disabled', Mute: 'Mute', Shift: 'Shift',
  MS_LEFT_CLICK: 'Mouse Left', MS_MID_CLICK: 'Mouse Middle', MS_RIGHT_CLICK: 'Mouse Right',
  MS_BUTTON4: 'Mouse 4', MS_BUTTON5: 'Mouse 5', MS_WHEEL_UP: 'Wheel Up', MS_WHEEL_DOWN: 'Wheel Down'
}
for (const [code] of KEY_TABLE) {
  if (BUTTON_NAMES[code] || !code.startsWith('KB_')) continue
  const k = code.slice(3)
  BUTTON_NAMES[code] = KEYBOARD_NAMES[k] ?? (/^NUM_\d$/.test(k) ? `Num ${k.slice(4)}` : k)
}
