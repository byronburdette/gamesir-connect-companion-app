// Byte diff → ranges to write.

/** A contiguous range [start, end) whose bytes must be written. */
export interface Range {
  start: number
  end: number
}

/**
 * Ranges where `target` differs from `current`. Ranges separated by fewer than `mergeGap`
 * unchanged bytes are merged: rewriting a few identical bytes costs less than another packet.
 */
export function diffRanges(current: Uint8Array, target: Uint8Array, mergeGap = 6): Range[] {
  if (current.length !== target.length) throw new Error(`Block sizes differ (${current.length} vs ${target.length})`)
  const ranges: Range[] = []
  for (let i = 0; i < target.length; i++) {
    if (current[i] === target[i]) continue
    const last = ranges[ranges.length - 1]
    if (last && i - last.end < mergeGap) last.end = i + 1
    else ranges.push({ start: i, end: i + 1 })
  }
  return ranges
}

export const countDiffBytes = (a: Uint8Array, b: Uint8Array) => a.reduce((n, x, i) => n + (x !== b[i] ? 1 : 0), 0)
