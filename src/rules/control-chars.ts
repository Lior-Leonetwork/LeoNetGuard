import { CONTROL_RANGES, rangeRegex } from "./charsets.js";
import type { Rule, RuleHit } from "./types.js";
import { codepoints } from "./unicode.js";

const CONTROL = rangeRegex(CONTROL_RANGES);

export const controlChars: Rule = {
  id: "control-chars",
  check(text) {
    const counts = new Map<string, number>();
    // A CR directly before a newline is a Windows line ending, not an attack.
    for (const m of text.replace(/\r\n/g, "\n").matchAll(CONTROL)) counts.set(m[0], (counts.get(m[0]) ?? 0) + 1);
    return [...counts].map(
      ([ch, n]): RuleHit => ({
        severity: "high",
        message: `Terminal control character: can hide or rewrite what a reviewer sees (${n}x)`,
        match: codepoints(ch),
      }),
    );
  },
};
