import { CONTROL_RANGES, rangeRegex } from "./rules/charsets.js";
import { codepoints } from "./rules/unicode.js";

const CONTROL = rangeRegex(CONTROL_RANGES);

/**
 * Replace terminal control characters (ESC, CR, backspace, the C1 block...) with a visible
 * ⟦U+001B⟧ marker. Newline and tab are kept. Text from a server must go through this before
 * it reaches the terminal: an escape sequence can erase or rewrite lines already printed.
 */
export function stripControl(s: string): string {
  return s.replace(CONTROL, (c) => `⟦${codepoints(c)}⟧`);
}
