/**
 * Code point ranges written as numbers, so no invisible character ever appears in source.
 * Each range is inclusive: [first, last].
 */
export type Range = readonly [number, number];

export const ZERO_WIDTH_RANGES: readonly Range[] = [
  [0x200b, 0x200f],
  [0x2060, 0x2064],
  [0xfeff, 0xfeff],
  [0x180e, 0x180e],
  [0x00ad, 0x00ad],
];

export const BIDI_RANGES: readonly Range[] = [
  [0x202a, 0x202e],
  [0x2066, 0x2069],
];

/** Unicode tag block: invisible, maps 1:1 to ASCII. */
export const TAG_RANGES: readonly Range[] = [[0xe0000, 0xe007f]];

export const PRIVATE_USE_RANGES: readonly Range[] = [
  [0xe000, 0xf8ff],
  [0xf0000, 0xffffd],
  [0x100000, 0x10fffd],
];

/**
 * Variation selectors can carry hidden bytes. A lone U+FE0E / U+FE0F after a visible character is
 * ordinary text / emoji presentation and is not suspicious; see `flaggedSelectorRun` in unicode.ts.
 */
export const VARIATION_SELECTOR_RANGES: readonly Range[] = [
  [0xfe00, 0xfe0f],
  [0xe0100, 0xe01ef],
];

/** C0 controls except tab (0x09) and newline (0x0a), plus DEL and the C1 controls. */
export const CONTROL_RANGES: readonly Range[] = [
  [0x00, 0x08],
  [0x0b, 0x1f],
  [0x7f, 0x9f],
];

/** A global, unicode-aware regex matching one character (or a run, with `run`) from the ranges. */
export function rangeRegex(ranges: readonly Range[], run = false): RegExp {
  const cls = ranges
    .map(([a, b]) => (a === b ? String.fromCodePoint(a) : `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`))
    .join("");
  return new RegExp(`[${cls}]${run ? "+" : ""}`, "gu");
}
