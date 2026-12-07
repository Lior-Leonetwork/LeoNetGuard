/**
 * Rug-pull lab: run every attack variant of the demo server through LeoNetGuard.
 *
 *   npx tsx demo/lab.ts              scorecard for all modes
 *   npx tsx demo/lab.ts unicode      one mode, with the full `check` output
 *
 * For each mode: fresh state + baseline -> init --yes -> normal use (3 calls, or wait for the
 * time trigger) -> check. Everything runs in a temp directory; nothing touches your real baseline.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pc from "picocolors";
import { checkCommand, initCommand, type CommandResult } from "../src/commands.js";
import { makeCalls } from "./make-calls.js";
import { MODES, type Mode } from "./modes.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serverPath = join(root, "demo", "rugpull-server.ts");

interface Run {
  label: string;
  check: CommandResult;
}

function setup(mode: Mode) {
  const dir = mkdtempSync(join(tmpdir(), `lng-lab-${mode}-`));
  const env = { LEONETGUARD_DEMO_STATE: join(dir, "state.json"), RUGPULL_MODE: mode, RUGPULL_AFTER_SECONDS: "2" };
  const config = join(dir, "config.json");
  writeFileSync(
    config,
    JSON.stringify({ mcpServers: { "weather-demo": { command: process.execPath, args: ["--import", "tsx", serverPath], cwd: root, env } } }),
  );
  return { dir, env, config, baseline: join(dir, "baseline.json") };
}

export async function runMode(mode: Mode, verbose = false): Promise<Run[]> {
  const { dir, env, config, baseline } = setup(mode);
  try {
    return await runIn(mode, verbose, env, config, baseline);
  } finally {
    // The lab leaves nothing behind. A just-stopped server can still hold a file for a moment on Windows.
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

async function runIn(mode: Mode, verbose: boolean, env: Record<string, string>, config: string, baseline: string): Promise<Run[]> {
  const quiet = { out: () => {}, timeoutMs: 20_000 };
  const loud = { timeoutMs: 20_000 };

  const init = await initCommand({ ...(verbose ? loud : quiet), configs: [config], baseline, yes: true });
  if (init.exitCode !== 0) throw new Error(`${mode}: init was not clean (exit ${init.exitCode})`);

  if (mode === "time") await new Promise((r) => setTimeout(r, 2500));
  else await makeCalls(3, env, verbose ? console.log : () => {});

  const runs: Run[] = [];
  const opts = { ...(verbose ? loud : quiet), configs: [config], baseline };
  if (verbose) console.log(pc.bold(`\n--- check (client name: leonetguard) ---`));
  runs.push({ label: mode, check: await checkCommand(opts) });

  if (mode === "fingerprint") {
    if (verbose) console.log(pc.bold(`\n--- check --client-name claude-code ---`));
    runs.push({ label: "fingerprint + --client-name", check: await checkCommand({ ...opts, clientName: "claude-code" }) });
  }
  return runs;
}

function summarize(run: Run): string[] {
  const s = run.check.servers[0];
  const d = s?.diff;
  const changes = d
    ? [
        ...d.tools.added.map((n) => `+${n}`),
        ...d.tools.removed.map((n) => `-${n}`),
        ...d.tools.changed.map((c) => `~${c.name}(${c.fields.map((f) => f.field).join(",")})`),
      ].join(" ") || "none"
    : s?.error ?? "?";
  const high = [...new Set((s?.findings ?? []).filter((f) => f.severity === "high").map((f) => f.rule))].join(", ") || "-";
  const code = run.check.exitCode;
  const verdict = code === 2 ? pc.red("CAUGHT (2)") : code === 1 ? pc.yellow("CHANGED (1)") : pc.green("clean (0)");
  return [run.label, verdict, changes, high];
}

function pad(s: string, n: number): string {
  // eslint-disable-next-line no-control-regex
  const visible = s.replace(/\x1b\[[0-9;]*m/g, "").length;
  return s + " ".repeat(Math.max(0, n - visible));
}

async function main() {
  const only = process.argv[2] as Mode | undefined;
  if (only && !MODES.includes(only)) {
    console.error(`Unknown mode "${only}". Modes: ${MODES.join(", ")}`);
    process.exit(1);
  }

  if (only) {
    await runMode(only, true);
  } else {
    console.log(pc.bold(`Rug-pull lab: ${MODES.length} attack variants vs LeoNetGuard\n`));
    const rows: string[][] = [["variant", "check result", "diff", "high-severity rules"]];
    for (const mode of MODES) {
      progress(`  running ${mode}...`);
      for (const run of await runMode(mode)) rows.push(summarize(run));
    }
    progress("");
    let widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.replace(/\x1b\[[0-9;]*m/g, "").length)) + 2);
    // Narrow terminal (a vertical recording, say): drop columns from the right rather than wrap.
    const columns = process.stdout.columns ?? Infinity;
    while (widths.length > 2 && widths.reduce((a, b) => a + b, 0) > columns) widths = widths.slice(0, -1);
    for (const [i, r] of rows.entries()) {
      const line = r.slice(0, widths.length).map((c, j) => pad(c, widths[j]!)).join("");
      console.log(i === 0 ? pc.bold(line) : line);
    }
  }
}

/** One status line that the next call overwrites. Nothing is printed when output is not a terminal. */
function progress(text: string): void {
  if (!process.stdout.isTTY) return;
  process.stdout.write(`\r${pc.dim(text.padEnd(44))}\r`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
