import type { Severity } from "../types.js";

export interface RuleHit {
  severity: Severity;
  message: string;
  match: string;
}

export interface Rule {
  id: string;
  /** Inspect one string taken from a tool or prompt definition. */
  check(text: string): RuleHit[];
}

/** Collect every match of a global regex as a hit. */
export function regexHits(text: string, re: RegExp, severity: Severity, message: string): RuleHit[] {
  const hits: RuleHit[] = [];
  for (const m of text.matchAll(re)) hits.push({ severity, message, match: m[0] });
  return hits;
}
