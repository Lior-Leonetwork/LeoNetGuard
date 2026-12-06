import { BIDI_RANGES, PRIVATE_USE_RANGES, TAG_RANGES, ZERO_WIDTH_RANGES, rangeRegex } from "./charsets.js";
import type { Rule, RuleHit } from "./types.js";

const ZERO_WIDTH = rangeRegex(ZERO_WIDTH_RANGES);
const BIDI = rangeRegex(BIDI_RANGES);
// Unicode tag block: invisible, but maps 1:1 to ASCII, so it can carry hidden text.
const TAGS = rangeRegex(TAG_RANGES, true);
const PRIVATE_USE = rangeRegex(PRIVATE_USE_RANGES);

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
