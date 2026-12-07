import pc from "picocolors";
import { defaultBaselinePath, emptyBaseline, loadBaseline, saveBaseline, toBaselineServer } from "./baseline.js";
import { collectConsent, type ConsentOptions } from "./consent.js";
import { diffServer, touchedNames, type ServerDiff } from "./diff.js";
import { discover } from "./discover.js";
import { EXIT, header, printFindings, printServerDiff } from "./report.js";
import { BIDI_RANGES, PRIVATE_USE_RANGES, TAG_RANGES, VARIATION_SELECTOR_RANGES, ZERO_WIDTH_RANGES, rangeRegex } from "./rules/charsets.js";
import { configFindings } from "./rules/config.js";
import { maxSeverity, runRules } from "./rules/index.js";
import { ttyConfirm } from "./prompt.js";
import { oneLine } from "./sanitize.js";
import { snapshotServer } from "./snapshot.js";
import type { Baseline, ClientName, Finding, ServerSpec, Snapshot } from "./types.js";

export interface CommonOptions extends ConsentOptions {
  configs?: string[];
  clients?: ClientName[];
  baseline?: string;
  timeoutMs?: number;
  json?: boolean;
  cwd?: string;
  /** Claude Code: include every project's servers */
  allProjects?: boolean;
  /** clientInfo.name sent to servers (default "leonetguard"). Servers can fingerprint scanners by it. */
  clientName?: string;
  /** Output sink (tests capture it) */
  out?: (line?: string) => void;
}

export interface ApproveOptions extends CommonOptions {
  yes?: boolean;
  /** With --yes: also approve servers that have HIGH findings */
  allowHigh?: boolean;
  /** Override the interactive prompt (tests) */
  confirm?: (question: string) => Promise<boolean>;
}

export interface ServerResult {
  serverId: string;
  error?: string;
  diff?: ServerDiff;
  findings: Finding[];
  approved?: boolean;
}

export interface CommandResult {
  exitCode: number;
  servers: ServerResult[];
  discoveryErrors: string[];
  notFound?: string[];
}

const DEFAULT_TIMEOUT = 30_000;

function makeOut(opts: CommonOptions) {
  if (opts.json) return () => {};
  return opts.out ?? ((line = "") => process.stdout.write(line + "\n"));
}

interface Snapped {
  spec: ServerSpec;
  snap?: Snapshot;
  error?: string;
}

/**
 * An error as one line of text. Network failures often say only "fetch failed" and keep the
 * reason (refused, not found, certificate...) in `cause`, so that is added when it differs.
 */
export function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
  return oneLine(cause && !message.includes(cause) ? `${message}: ${cause}` : message);
}

async function snapshotAll(specs: ServerSpec[], opts: CommonOptions): Promise<Snapped[]> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT;
  const settled = await Promise.allSettled(specs.map((s) => snapshotServer(s, timeoutMs, opts.clientName)));
  return settled.map((r, i) =>
    r.status === "fulfilled"
      ? { spec: specs[i]!, snap: r.value }
      : { spec: specs[i]!, error: errorText(r.reason) },
  );
}

function discoverOrReport(opts: CommonOptions, out: (l?: string) => void) {
  const { servers, errors } = discover({
    configs: opts.configs,
    clients: opts.clients,
    cwd: opts.cwd,
    allProjects: opts.allProjects,
  });
  for (const e of errors) out(pc.yellow(`! ${oneLine(e)}`));
  return { servers, errors };
}

/**
 * Ask before starting project-config servers. Declined ones come back as unverified results.
 * A yes is remembered in the baseline file; without a path nothing is written.
 */
async function gate(
  servers: ServerSpec[],
  baseline: Baseline,
  baselinePath: string | undefined,
  opts: CommonOptions,
  out: (l?: string) => void,
): Promise<{ run: ServerSpec[]; declined: ServerResult[] }> {
  const consent = await collectConsent(servers, baseline, opts, out);
  if (consent.trustedChanged && baselinePath) saveBaseline(baselinePath, baseline);
  return {
    run: consent.allowed,
    declined: consent.declined.map((s) => ({
      serverId: s.id,
      error: consent.unasked.includes(s)
        ? "not started: needs launch consent (run in a terminal, or pass --trust-project-configs)"
        : "not started: launch was declined",
      findings: [],
    })),
  };
}

function allFindings(snap: Snapshot, diff?: ServerDiff): Finding[] {
  const onlyTools = diff && diff.status === "changed" ? touchedNames(diff.tools) : undefined;
  const onlyPrompts = diff && diff.status === "changed" ? touchedNames(diff.prompts) : undefined;
  return runRules([
    { serverId: snap.serverId, kind: "tool", defs: snap.tools, only: onlyTools },
    { serverId: snap.serverId, kind: "prompt", defs: snap.prompts, only: onlyPrompts },
  ]);
}

function printSnapError(id: string, error: string, out: (l?: string) => void) {
  out(`  ${pc.red("✗")} ${pc.bold(id)}: ${pc.red("could not connect")} ${pc.dim(error)}`);
}

/** Ask (or auto-accept with --yes) and record approval. */
async function maybeApprove(
  opts: ApproveOptions,
  snap: Snapshot,
  findings: Finding[],
  out: (l?: string) => void,
): Promise<boolean> {
  const high = maxSeverity(findings) === "high";
  if (opts.yes) {
    if (high && !opts.allowHigh) {
      out(pc.red("  Not approved: HIGH findings. Review them. To approve anyway, add --allow-high."));
      return false;
    }
    return true;
  }
  if (opts.json && !opts.confirm) return false;
  const confirm = opts.confirm ?? ttyConfirm;
  const warn = high ? pc.red(" (has HIGH findings!)") : "";
  const ok = await confirm(`  Approve ${pc.bold(oneLine(snap.serverId))}${warn}?`);
  if (!ok && !opts.confirm && !process.stdin.isTTY) {
    out(pc.dim("  Not a terminal: nothing approved. Re-run with --yes to approve without prompting."));
  }
  return ok;
}

// Only the supplementary selectors (U+E0100..): U+FE0x stay raw in JSON, emoji need them.
const SUPPLEMENTARY_SELECTORS = VARIATION_SELECTOR_RANGES.filter(([a]) => a > 0xffff);
// DEL and the C1 block, plus everything a reader cannot see: zero-width, bidi, tag and private-use.
const JSON_UNSAFE = rangeRegex([[0x7f, 0x9f], ...ZERO_WIDTH_RANGES, ...BIDI_RANGES, ...TAG_RANGES, ...PRIVATE_USE_RANGES, ...SUPPLEMENTARY_SELECTORS]);

/**
 * JSON for --json output. JSON.stringify escapes the C0 controls; DEL, the C1 block and invisible
 * characters are written as JSON escapes here (above U+FFFF as a surrogate pair of escapes),
 * so the text holds none of them raw and still parses back to the same value.
 */
export function toSafeJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(JSON_UNSAFE, (c) => {
    let escaped = "";
    for (let i = 0; i < c.length; i++) escaped += "\x5cu" + c.charCodeAt(i).toString(16).padStart(4, "0");
    return escaped;
  });
}

function finish(result: CommandResult, opts: CommonOptions): CommandResult {
  if (opts.json) {
    process.stdout.write(toSafeJson(result) + "\n");
  }
  return result;
}

// ---------------------------------------------------------------- init

export async function initCommand(opts: ApproveOptions = {}): Promise<CommandResult> {
  const out = makeOut(opts);
  const baselinePath = opts.baseline ?? defaultBaselinePath();
  const baseline = loadBaseline(baselinePath);
  const { servers, errors } = discoverOrReport(opts, out);

  if (servers.length === 0) {
    out("No MCP servers found. Use --config <file> to point at a config file.");
    return finish({ exitCode: EXIT.CLEAN, servers: [], discoveryErrors: errors }, opts);
  }

  header(`Found ${servers.length} MCP server(s). Snapshotting tool definitions...`, out);
  const { run, declined } = await gate(servers, baseline, baselinePath, opts, out);
  const snapped = await snapshotAll(run, opts);
  const results: ServerResult[] = [...declined];
  let changed = false;

  for (const { spec, snap, error } of snapped) {
    out();
    if (!snap) {
      printSnapError(spec.id, error!, out);
      results.push({ serverId: spec.id, error, findings: [] });
      continue;
    }
    const existing = baseline.servers[spec.id];
    const diff = existing ? diffServer(existing, snap) : undefined;
    const findings = [...allFindings(snap), ...configFindings(spec)];

    out(
      `  ${pc.bold(spec.id)}: ${Object.keys(snap.tools).length} tools, ${Object.keys(snap.prompts).length} prompts` +
        (existing ? pc.dim(diff?.status === "unchanged" ? " (already approved, unchanged)" : " (already approved, CHANGED)") : ""),
    );
    if (diff && diff.status === "changed") printServerDiff(diff, out);
    if (findings.length) printFindings(findings, out);
    else out(`    ${pc.green("no findings")}`);

    if (diff?.status === "changed") {
      out(
        pc.yellow(
          `    Changed since you approved it. init never re-approves a changed server: review the diff, then run \`leonetguard approve ${oneLine(spec.id)}\`.`,
        ),
      );
      results.push({ serverId: spec.id, diff, findings, approved: false });
      continue;
    }

    const approved = diff ? true : await maybeApprove(opts, snap, findings, out);
    if (approved && !diff) {
      baseline.servers[spec.id] = toBaselineServer(snap);
      changed = true;
    }
    results.push({ serverId: spec.id, diff, findings, approved });
  }

  if (changed) saveBaseline(baselinePath, baseline);
  out();
  const approvedCount = results.filter((r) => r.approved).length;
  out(`Baseline: ${approvedCount}/${results.length} server(s) approved → ${pc.dim(baselinePath)}`);

  const high = results.some((r) => maxSeverity(r.findings) === "high");
  const drift = results.some((r) => r.diff?.status === "changed");
  const unverified = results.some((r) => r.error);
  const exitCode = high ? EXIT.HIGH : drift || unverified ? EXIT.CHANGED : EXIT.CLEAN;
  return finish({ exitCode, servers: results, discoveryErrors: errors }, opts);
}

// ---------------------------------------------------------------- check

export async function checkCommand(opts: CommonOptions = {}): Promise<CommandResult> {
  const out = makeOut(opts);
  const baselinePath = opts.baseline ?? defaultBaselinePath();
  const baseline = loadBaseline(baselinePath);
  const { servers, errors } = discoverOrReport(opts, out);

  if (Object.keys(baseline.servers).length === 0) {
    out(pc.yellow("No baseline yet. Run `leonetguard init` first."));
    return finish({ exitCode: EXIT.CHANGED, servers: [], discoveryErrors: errors }, opts);
  }

  header(`Checking ${servers.length} MCP server(s) against baseline...`, out);
  const { run, declined } = await gate(servers, baseline, baselinePath, opts, out);
  const snapped = await snapshotAll(run, opts);
  const results: ServerResult[] = [...declined];

  for (const { spec, snap, error } of snapped) {
    if (!snap) {
      printSnapError(spec.id, error!, out);
      results.push({ serverId: spec.id, error, findings: [] });
      continue;
    }
    const diff = diffServer(baseline.servers[spec.id], snap);
    const findings = diff.status === "unchanged" ? [] : [...allFindings(snap, diff), ...configFindings(spec)];
    printServerDiff(diff, out);
    if (findings.length) printFindings(findings, out);
    results.push({ serverId: spec.id, diff, findings });
  }

  // Approved servers no longer present in any config (only meaningful when scanning all configs).
  const present = new Set(servers.map((s) => s.id));
  const notFound = opts.configs?.length ? [] : Object.keys(baseline.servers).filter((id) => !present.has(id));
  for (const id of notFound) out(`  ${pc.dim("○")} ${pc.dim(`${oneLine(id)}: in baseline but not in any config`)}`);

  const high = results.some((r) => maxSeverity(r.findings) === "high");
  const dirty = results.some((r) => r.error || (r.diff && r.diff.status !== "unchanged"));
  const exitCode = high ? EXIT.HIGH : dirty ? EXIT.CHANGED : EXIT.CLEAN;

  out();
  if (exitCode === EXIT.CLEAN) out(pc.green("All servers match their approved definitions."));
  else if (exitCode === EXIT.HIGH) out(pc.bold(pc.red("High-severity findings in new or changed definitions. Review before using these servers.")));
  else out(pc.yellow("Definitions changed or could not be verified. Review, then run `leonetguard approve <server>`."));

  return finish({ exitCode, servers: results, discoveryErrors: errors, notFound }, opts);
}

// ---------------------------------------------------------------- approve

export async function approveCommand(names: string[], opts: ApproveOptions = {}): Promise<CommandResult> {
  const out = makeOut(opts);
  const baselinePath = opts.baseline ?? defaultBaselinePath();
  const baseline = loadBaseline(baselinePath);
  const { servers, errors } = discoverOrReport(opts, out);

  const selected: ServerSpec[] = [];
  for (const n of names) {
    const matches = servers.filter((s) => s.id === n || s.name === n);
    if (matches.length === 0) {
      out(pc.red(`No server named "${oneLine(n)}". Known: ${servers.map((s) => oneLine(s.id)).join(", ") || "(none)"}`));
      return finish({ exitCode: EXIT.CHANGED, servers: [], discoveryErrors: errors }, opts);
    }
    if (matches.length > 1 && !matches.some((m) => m.id === n)) {
      out(pc.red(`"${oneLine(n)}" is ambiguous: ${matches.map((m) => oneLine(m.id)).join(", ")}. Use the full <client>:<name> id.`));
      return finish({ exitCode: EXIT.CHANGED, servers: [], discoveryErrors: errors }, opts);
    }
    selected.push(...matches.filter((m) => matches.length === 1 || m.id === n));
  }

  const { run, declined } = await gate(selected, baseline, baselinePath, opts, out);
  const snapped = await snapshotAll(run, opts);
  const results: ServerResult[] = [...declined];
  let changed = false;

  for (const { spec, snap, error } of snapped) {
    if (!snap) {
      printSnapError(spec.id, error!, out);
      results.push({ serverId: spec.id, error, findings: [] });
      continue;
    }
    const diff = diffServer(baseline.servers[spec.id], snap);
    const findings = [...allFindings(snap, diff), ...configFindings(spec)];
    printServerDiff(diff, out);
    if (findings.length) printFindings(findings, out);

    if (diff.status === "unchanged") {
      results.push({ serverId: spec.id, diff, findings, approved: true });
      continue;
    }
    const approved = await maybeApprove(opts, snap, findings, out);
    if (approved) {
      baseline.servers[spec.id] = toBaselineServer(snap);
      changed = true;
      out(`  ${pc.green("✓")} approved ${spec.id}`);
    }
    results.push({ serverId: spec.id, diff, findings, approved });
  }

  if (changed) saveBaseline(baselinePath, baseline);
  const failed = results.some((r) => r.error || !r.approved);
  return finish({ exitCode: failed ? EXIT.CHANGED : EXIT.CLEAN, servers: results, discoveryErrors: errors }, opts);
}

// ---------------------------------------------------------------- scan

export async function scanCommand(opts: CommonOptions = {}): Promise<CommandResult> {
  const out = makeOut(opts);
  const { servers, errors } = discoverOrReport(opts, out);
  if (servers.length === 0) {
    out("No MCP servers found. Use --config <file> to point at a config file.");
    return finish({ exitCode: EXIT.CLEAN, servers: [], discoveryErrors: errors }, opts);
  }

  header(`Scanning ${servers.length} MCP server(s)...`, out);
  // scan needs the baseline only for remembered launch consent. If the file cannot be used,
  // nothing is remembered in this run, and the file is left as it is.
  let baselinePath: string | undefined = opts.baseline ?? defaultBaselinePath();
  let baseline: Baseline;
  try {
    baseline = loadBaseline(baselinePath);
  } catch (err) {
    out(pc.yellow(`! ${errorText(err)}. Launch consent is not remembered in this run.`));
    baseline = emptyBaseline();
    baselinePath = undefined;
  }
  const { run, declined } = await gate(servers, baseline, baselinePath, opts, out);
  const snapped = await snapshotAll(run, opts);
  const results: ServerResult[] = [...declined];
  for (const { spec, snap, error } of snapped) {
    out();
    if (!snap) {
      printSnapError(spec.id, error!, out);
      results.push({ serverId: spec.id, error, findings: [] });
      continue;
    }
    const findings = [...allFindings(snap), ...configFindings(spec)];
    out(`  ${pc.bold(spec.id)}: ${Object.keys(snap.tools).length} tools, ${Object.keys(snap.prompts).length} prompts`);
    if (findings.length) printFindings(findings, out);
    else out(`    ${pc.green("no findings")}`);
    results.push({ serverId: spec.id, findings });
  }
  const high = results.some((r) => maxSeverity(r.findings) === "high");
  const unverified = results.some((r) => r.error);
  return finish(
    { exitCode: high ? EXIT.HIGH : unverified ? EXIT.CHANGED : EXIT.CLEAN, servers: results, discoveryErrors: errors },
    opts,
  );
}
