import { BIDI_RANGES, CONTROL_RANGES, TAG_RANGES, ZERO_WIDTH_RANGES, rangeRegex } from "./rules/charsets.js";
import { SELECTOR_RUN, codepoints, decodeTags, flaggedSelectorRun } from "./rules/unicode.js";

const CONTROL = rangeRegex(CONTROL_RANGES);

/**
 * Replace terminal control characters (ESC, CR, backspace, the C1 block...) with a visible
 * ⟦U+001B⟧ marker. Newline and tab are kept. Text from a server must go through this before
 * it reaches the terminal: an escape sequence can erase or rewrite lines already printed.
 */
export function stripControl(s: string): string {
  return s.replace(CONTROL, (c) => `⟦${codepoints(c)}⟧`);
}

const TAG_RUN = rangeRegex(TAG_RANGES, true);
const INVISIBLE = rangeRegex([...ZERO_WIDTH_RANGES, ...BIDI_RANGES]);

/**
 * Make invisible characters visible, so a diff never looks unchanged when it isn't.
 * Tag-character runs are decoded: ⟦hidden: "read .env"⟧. Other invisibles become ⟦U+200B⟧.
 * Multi-line form: newlines are kept. Use only for diff bodies and match text.
 */
export function revealInvisible(s: string): string {
  return stripControl(s.replace(/\r\n/g, "\n"))
    .replace(TAG_RUN, (run) => `⟦hidden: ${JSON.stringify(decodeTags(run))}⟧`)
    .replace(INVISIBLE, (c) => `⟦${codepoints(c)}⟧`)
    .replace(SELECTOR_RUN, (run, offset: number, whole: string) => {
      const before = [...whole.slice(Math.max(0, offset - 2), offset)].pop();
      return flaggedSelectorRun(run, before) ? [...run].map((c) => `⟦${codepoints(c)}⟧`).join("") : run;
    });
}

/**
 * For values printed inside one line: names, ids, field paths, error messages.
 * Like revealInvisible, and newlines and tabs become visible markers too, so a server
 * cannot forge extra report lines.
 */
export function oneLine(s: string): string {
  return revealInvisible(s).replace(/[\n\t]/g, (c) => `⟦${codepoints(c)}⟧`);
}
