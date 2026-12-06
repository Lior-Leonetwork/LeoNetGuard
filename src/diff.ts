import { canonicalJson } from "./canonical.js";
import type { BaselineServer, DefinitionEntry, Snapshot } from "./types.js";

export interface FieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface DefinitionChange {
  name: string;
  fields: FieldChange[];
}

export interface DefinitionDiff {
  added: string[];
  removed: string[];
  changed: DefinitionChange[];
}

export interface ServerDiff {
  serverId: string;
  /** `new`: not in the baseline at all */
  status: "new" | "unchanged" | "changed";
  specChanged: boolean;
  tools: DefinitionDiff;
  prompts: DefinitionDiff;
}

function fieldChanges(before: unknown, after: unknown): FieldChange[] {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].sort();
  const out: FieldChange[] = [];
  for (const k of keys) {
    if (canonicalJson(b[k]) !== canonicalJson(a[k])) out.push({ field: k, before: b[k], after: a[k] });
  }
  return out;
}

export function diffDefinitions(
  before: Record<string, DefinitionEntry>,
  after: Record<string, DefinitionEntry>,
): DefinitionDiff {
  const added = Object.keys(after).filter((n) => !(n in before)).sort();
  const removed = Object.keys(before).filter((n) => !(n in after)).sort();
  const changed: DefinitionChange[] = [];
  for (const name of Object.keys(after).sort()) {
    const b = before[name];
    const a = after[name]!;
    if (b && b.hash !== a.hash) changed.push({ name, fields: fieldChanges(b.raw, a.raw) });
  }
  return { added, removed, changed };
}

function isEmpty(d: DefinitionDiff): boolean {
  return d.added.length === 0 && d.removed.length === 0 && d.changed.length === 0;
}

export function diffServer(baseline: BaselineServer | undefined, snap: Snapshot): ServerDiff {
  if (!baseline) {
    return {
      serverId: snap.serverId,
      status: "new",
      specChanged: false,
      tools: { added: Object.keys(snap.tools).sort(), removed: [], changed: [] },
      prompts: { added: Object.keys(snap.prompts).sort(), removed: [], changed: [] },
    };
  }
  const tools = diffDefinitions(baseline.tools, snap.tools);
  const prompts = diffDefinitions(baseline.prompts, snap.prompts);
  const specChanged = baseline.specHash !== snap.specHash;
  const status = specChanged || !isEmpty(tools) || !isEmpty(prompts) ? "changed" : "unchanged";
  return { serverId: snap.serverId, status, specChanged, tools, prompts };
}

/** Names of definitions that are new or changed: these are the ones rules should run on during `check`. */
export function touchedNames(d: DefinitionDiff): Set<string> {
  return new Set([...d.added, ...d.changed.map((c) => c.name)]);
}
