import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Baseline, BaselineServer, Snapshot } from "./types.js";

export function defaultBaselinePath(): string {
  const home = process.env.LEONETGUARD_HOME ?? join(homedir(), ".leonetguard");
  return join(home, "baseline.json");
}

export function emptyBaseline(): Baseline {
  return { version: 1, servers: {} };
}

function isMap(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function loadBaseline(path: string): Baseline {
  if (!existsSync(path)) return emptyBaseline();
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`Could not parse baseline ${path}: ${(err as Error).message}`);
  }
  const b = json as Partial<Baseline> | null;
  if (!isMap(b) || b.version !== 1 || !isMap(b.servers) || (b.trusted !== undefined && !isMap(b.trusted))) {
    throw new Error(`Unsupported baseline format in ${path}`);
  }
  return b as Baseline;
}

/** Atomic write: temp file then rename, so a crash never leaves half a baseline. */
export function saveBaseline(path: string, baseline: Baseline): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(baseline, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
}

export function toBaselineServer(snap: Snapshot, now = new Date()): BaselineServer {
  return {
    specHash: snap.specHash,
    approvedAt: now.toISOString(),
    tools: snap.tools,
    prompts: snap.prompts,
  };
}
