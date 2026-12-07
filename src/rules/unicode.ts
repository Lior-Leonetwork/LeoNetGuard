import {
  BIDI_RANGES,
  CONTROL_RANGES,
  PRIVATE_USE_RANGES,
  TAG_RANGES,
  VARIATION_SELECTOR_RANGES,
  ZERO_WIDTH_RANGES,
  rangeRegex,
} from "./charsets.js";
import type { Rule, RuleHit } from "./types.js";

const ZERO_WIDTH = rangeRegex(ZERO_WIDTH_RANGES);
const BIDI = rangeRegex(BIDI_RANGES);
// Unicode tag block: invisible, but maps 1:1 to ASCII, so it can carry hidden text.
const TAGS = rangeRegex(TAG_RANGES, true);
const PRIVATE_USE = rangeRegex(PRIVATE_USE_RANGES);
export const SELECTOR_RUN = rangeRegex(VARIATION_SELECTOR_RANGES, true);

const NOT_VISIBLE = rangeRegex([
  ...ZERO_WIDTH_RANGES,
  ...BIDI_RANGES,
  ...TAG_RANGES,
  ...CONTROL_RANGES,
  ...VARIATION_SELECTOR_RANGES,
  [0x09, 0x0a],
  [0x20, 0x20],
  [0xa0, 0xa0],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x3000, 0x3000],
]);

/**
 * Decide whether a run of variation selectors is suspicious. Only a single U+FE0E or U+FE0F
 * directly after a visible character (text / emoji presentation) is normal; everything else
 * (any other selector, any run of two or more) can carry hidden bytes.
 * `before` is the code point just before the run, if any.
 */
export function flaggedSelectorRun(run: string, before: string | undefined): boolean {
  const cps = [...run];
  if (cps.length !== 1) return true;
  const cp = cps[0]!.codePointAt(0)!;
  if (cp !== 0xfe0e && cp !== 0xfe0f) return true;
  if (before === undefined) return true;
  NOT_VISIBLE.lastIndex = 0;
  return NOT_VISIBLE.test(before);
}

/** Variation selectors worth reporting, one entry per selector character. */
export function flaggedSelectors(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(SELECTOR_RUN)) {
    const before = [...text.slice(Math.max(0, m.index! - 2), m.index!)].pop();
    if (flaggedSelectorRun(m[0], before)) out.push(...m[0]);
  }
  return out;
}

const LATIN = /\p{Script=Latin}/u;
const CONFUSABLE_SCRIPTS = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

export function codepoints(s: string): string {
  return [...s].map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`).join(" ");
}

/** Decode Unicode tag characters back to the ASCII they smuggle. */
export function decodeTags(s: string): string {
  return [...s]
    .map((c) => {
      const cp = c.codePointAt(0)! - 0xe0000;
      return cp >= 0x20 && cp < 0x7f ? String.fromCharCode(cp) : "";
    })
    .join("");
}

function hitsFor(text: string, re: RegExp, message: string): RuleHit[] {
  const counts = new Map<string, number>();
  for (const m of text.matchAll(re)) counts.set(m[0], (counts.get(m[0]) ?? 0) + 1);
  return [...counts].map(([ch, n]) => ({
    severity: "high" as const,
    message: `${message} (${n}x)`,
    match: codepoints(ch),
  }));
}

export const unicode: Rule = {
  id: "hidden-unicode",
  check(text) {
    const hits: RuleHit[] = [
      ...hitsFor(text, ZERO_WIDTH, "Zero-width / invisible character"),
      ...hitsFor(text, BIDI, "Bidirectional override character"),
      ...hitsFor(text, PRIVATE_USE, "Private-use character"),
    ];

    const selectors = new Map<string, number>();
    for (const ch of flaggedSelectors(text)) selectors.set(ch, (selectors.get(ch) ?? 0) + 1);
    for (const [ch, n] of selectors) {
      hits.push({
        severity: "high",
        message: `Variation selector (can carry hidden bytes) (${n}x)`,
        match: codepoints(ch),
      });
    }

    for (const m of text.matchAll(TAGS)) {
      const decoded = decodeTags(m[0]);
      hits.push({
        severity: "high",
        message: "Unicode tag characters: invisible text",
        match: decoded ? `hidden text: "${decoded}"` : codepoints(m[0]),
      });
    }

    // Homoglyph mixing: one word with both Latin and Cyrillic/Greek letters ("pаypal" with Cyrillic а).
    for (const word of text.match(/[\p{L}\p{M}]+/gu) ?? []) {
      if (LATIN.test(word) && CONFUSABLE_SCRIPTS.test(word)) {
        hits.push({ severity: "medium", message: "Mixed-script word (possible homoglyph)", match: word });
      }
    }
    return hits;
  },
};
