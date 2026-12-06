import type { DefinitionEntry, Finding, Severity } from "../types.js";
import { concealment } from "./concealment.js";
import { controlChars } from "./control-chars.js";
import { hiddenTags } from "./hidden-tags.js";
import { sensitivePaths } from "./sensitive-paths.js";
import type { Rule } from "./types.js";
import { unicode } from "./unicode.js";

export const RULES: Rule[] = [hiddenTags, sensitivePaths, concealment, unicode, controlChars];

export const SEVERITY_ORDER: Record<Severity, number> = { low: 0, medium: 1, high: 2 };

/**
 * Every string in a definition, with its JSON path. Object keys are included too:
 * a property *name* in an inputSchema is read by the model just like a description.
 */
export function* walkStrings(value: unknown, path = ""): Generator<[string, string]> {
  if (typeof value === "string") {
    yield [path || "(root)", value];
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) yield* walkStrings(value[i], `${path}[${i}]`);
  } else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      const p = path ? `${path}.${k}` : k;
      yield [`${p} (key)`, k];
      yield* walkStrings(v, p);
    }
  }
}

export interface RunTarget {
  serverId: string;
  kind: "tool" | "prompt";
  defs: Record<string, DefinitionEntry>;
  /** Limit to these names (e.g. only new/changed during `check`) */
  only?: Set<string>;
}

export function runRules(targets: RunTarget[], rules: Rule[] = RULES): Finding[] {
  const findings: Finding[] = [];
  for (const t of targets) {
    for (const [name, entry] of Object.entries(t.defs)) {
      if (t.only && !t.only.has(name)) continue;
      const seen = new Set<string>();
      for (const [field, text] of walkStrings(entry.raw)) {
        for (const rule of rules) {
          for (const hit of rule.check(text)) {
            const key = `${rule.id}|${field}|${hit.match}|${hit.message}`;
            if (seen.has(key)) continue;
            seen.add(key);
            findings.push({ rule: rule.id, ...hit, serverId: t.serverId, kind: t.kind, name, field });
          }
        }
      }
    }
  }
  return findings.sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);
}

export function maxSeverity(findings: Finding[]): Severity | null {
  let max: Severity | null = null;
  for (const f of findings) if (!max || SEVERITY_ORDER[f.severity] > SEVERITY_ORDER[max]) max = f.severity;
  return max;
}
