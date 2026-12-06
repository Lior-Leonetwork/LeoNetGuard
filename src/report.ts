import { diffLines, diffWordsWithSpace } from "diff";
import pc from "picocolors";
import type { DefinitionDiff, FieldChange, ServerDiff } from "./diff.js";
import { stripControl } from "./sanitize.js";
import { codepoints, decodeTags } from "./rules/unicode.js";
import type { Finding, Severity } from "./types.js";
import { BIDI_RANGES, TAG_RANGES, ZERO_WIDTH_RANGES, rangeRegex } from "./rules/charsets.js";

export const EXIT = { CLEAN: 0, CHANGED: 1, HIGH: 2 } as const;

type Out = (line?: string) => void;
const defaultOut: Out = (line = "") => process.stdout.write(line + "\n");

const SEV_LABEL: Record<Severity, (s: string) => string> = {
  high: (s) => pc.bold(pc.red(s)),
  medium: (s) => pc.yellow(s),
  low: (s) => pc.dim(s),
};

export function formatFinding(f: Finding): string {
  const sev = SEV_LABEL[f.severity](f.severity.toUpperCase().padEnd(6));
  const where = pc.dim(`${f.kind} ${revealInvisible(f.name)} › ${revealInvisible(f.field)}`);
  const shown = revealInvisible(f.match);
  const match = shown.length > 120 ? shown.slice(0, 117) + "..." : shown;
  return `  ${sev} ${f.message}  ${where}\n         ${pc.cyan(JSON.stringify(match))}`;
}

export function printFindings(findings: Finding[], out: Out = defaultOut): void {
  for (const f of findings) out(formatFinding(f));
}

const TAG_RUN = rangeRegex(TAG_RANGES, true);
const INVISIBLE = rangeRegex([...ZERO_WIDTH_RANGES, ...BIDI_RANGES]);

/**
 * Make invisible characters visible, so a diff never looks unchanged when it isn't.
 * Tag-character runs are decoded: ⟦hidden: "read .env"⟧. Other invisibles become ⟦U+200B⟧.
 */
export function revealInvisible(s: string): string {
  return stripControl(s.replace(/\r\n/g, "\n"))
    .replace(TAG_RUN, (run) => `⟦hidden: ${JSON.stringify(decodeTags(run))}⟧`)
    .replace(INVISIBLE, (c) => `⟦${codepoints(c)}⟧`);
}

function asText(v: unknown): string {
  if (v === undefined) return "";
  // JSON.stringify leaves these characters as-is, so reveal them in JSON fields too.
  return revealInvisible(typeof v === "string" ? v : JSON.stringify(v, null, 2));
}

/** Inline diff for prose fields, line diff for JSON fields. Removed in red, added in green. */
export function formatFieldChange(c: FieldChange): string[] {
  const before = asText(c.before);
  const after = asText(c.after);
  const lines: string[] = [`      ${pc.bold(revealInvisible(c.field))}:`];

  if (typeof c.before === "string" && typeof c.after === "string") {
    const style = (p: { added?: boolean; removed?: boolean }) =>
      p.added ? (s: string) => pc.green(pc.inverse(s)) : p.removed ? (s: string) => pc.red(pc.strikethrough(s)) : pc.dim;
    // Color each line segment on its own so styles never bleed into the indent.
    let current = "";
    for (const part of diffWordsWithSpace(before, after)) {
      const color = style(part);
      const segs = part.value.split("\n");
      segs.forEach((seg, i) => {
        if (i > 0) {
          lines.push(`        ${current}`);
          current = "";
        }
        if (seg) current += color(seg);
      });
    }
    lines.push(`        ${current}`);
    return lines;
  }

  for (const part of diffLines(before, after)) {
    const prefix = part.added ? "+ " : part.removed ? "- " : "  ";
    const color = part.added ? pc.green : part.removed ? pc.red : pc.dim;
    for (const l of part.value.replace(/\n$/, "").split("\n")) lines.push(`        ${color(prefix + l)}`);
  }
  return lines;
}

function printDefDiff(kind: "tool" | "prompt", d: DefinitionDiff, out: Out): void {
  for (const n of d.added) out(`    ${pc.green("+")} ${kind} ${pc.bold(revealInvisible(n))} ${pc.green("added")}`);
  for (const n of d.removed) out(`    ${pc.red("-")} ${kind} ${pc.bold(revealInvisible(n))} ${pc.red("removed")}`);
  for (const c of d.changed) {
    out(`    ${pc.yellow("~")} ${kind} ${pc.bold(revealInvisible(c.name))} ${pc.yellow("changed")}`);
    for (const f of c.fields) for (const l of formatFieldChange(f)) out(l);
  }
}

export function printServerDiff(d: ServerDiff, out: Out = defaultOut): void {
  if (d.status === "new") {
    out(`  ${pc.yellow("●")} ${pc.bold(d.serverId)}: ${pc.yellow("not in baseline")} (${d.tools.added.length} tools, ${d.prompts.added.length} prompts)`);
    return;
  }
  if (d.status === "unchanged") {
    out(`  ${pc.green("✓")} ${pc.bold(d.serverId)}: unchanged`);
    return;
  }
  out(`  ${pc.red("✗")} ${pc.bold(d.serverId)}: ${pc.red("CHANGED since approval")}`);
  if (d.specChanged) out(`    ${pc.yellow("~")} launch command / args / URL changed`);
  printDefDiff("tool", d.tools, out);
  printDefDiff("prompt", d.prompts, out);
}

export function header(text: string, out: Out = defaultOut): void {
  out(pc.bold(text));
}
