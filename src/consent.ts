import pc from "picocolors";
import { hashValue } from "./canonical.js";
import { ttyConfirm } from "./prompt.js";
import { isSecretFlag, looksSecret, redactArgs, redactUrl, REDACTED } from "./redact.js";
import { launchPath, resolveCommand } from "./resolve.js";
import { oneLine } from "./sanitize.js";
import { specHash } from "./snapshot.js";
import type { Baseline, ServerSpec } from "./types.js";

export interface ConsentOptions {
  /** Start servers from project configs without asking */
  trustProjectConfigs?: boolean;
  json?: boolean;
  /** Override the interactive prompt (tests) */
  confirmLaunch?: (question: string) => Promise<boolean>;
}

export interface ConsentResult {
  allowed: ServerSpec[];
  /** Every server that will not be started */
  declined: ServerSpec[];
  /** The declined servers nobody said no to: there was no way to ask (--json, or no terminal) */
  unasked: ServerSpec[];
  /** True when baseline.trusted gained an entry and the baseline must be saved */
  trustedChanged: boolean;
}

/**
 * What a yes covers: the launch spec plus every env and header value. A value can load code
 * (NODE_OPTIONS, PATH...), so changing one asks again. Only this SHA-256 is stored.
 */
export function consentHash(spec: ServerSpec): string {
  return hashValue({ spec: specHash(spec), env: spec.env, headers: spec.headers });
}

/**
 * Only servers from configs in the working directory need consent: those can arrive with a
 * cloned repo. No question only after a yes for this exact launch in this folder (the id of a
 * project server carries its folder). An approved baseline entry is not consent to start.
 */
export function needsConsent(spec: ServerSpec, baseline: Baseline): boolean {
  if (spec.scope !== "project") return false;
  return baseline.trusted?.[spec.id] !== consentHash(spec);
}

// Variables that decide which code runs. Their value is always shown, whatever the name looks like.
const CODE_LOADING = new Set(["NODE_OPTIONS", "PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "PYTHONPATH", "PYTHONSTARTUP"]);

function loadsCode(name: string): boolean {
  const upper = name.toUpperCase();
  if (CODE_LOADING.has(upper) || upper.startsWith("DYLD_")) return true;
  // npm_config_registry and friends redirect what gets installed; npm_config_*authToken / *password are credentials.
  return upper.startsWith("NPM_CONFIG_") && !/AUTH|TOKEN|PASSWORD/.test(upper);
}

function showEnv(name: string, value: string): string {
  const hide = !loadsCode(name) && (isSecretFlag(name) || looksSecret(value));
  return `${oneLine(name)}=${hide ? REDACTED : oneLine(value)}`;
}

/** Quote what would otherwise blur argument boundaries: `"a b"` is one argument, `a b` is two. */
function quote(arg: string): string {
  return arg === "" || /\s/.test(arg) ? JSON.stringify(arg) : arg;
}

/** The program that would really start: the bare name resolved on PATH, as `connect` does. */
function shownCommand(spec: ServerSpec): string {
  const raw = spec.command ?? "";
  try {
    return quote(resolveCommand(raw, launchPath(spec)));
  } catch {
    return `${quote(raw)} (not found on PATH)`;
  }
}

/** What would run, safe to print: secrets redacted, header values never shown. */
export function describeLaunch(spec: ServerSpec): string[] {
  const lines = [`      config : ${oneLine(spec.source)}`];
  if (spec.transport === "stdio") {
    const command = [shownCommand(spec), ...redactArgs(spec.args ?? []).map(quote)].join(" ");
    lines.push(`      command: ${pc.yellow(oneLine(command))}`);
    if (spec.cwd) lines.push(`      cwd    : ${oneLine(spec.cwd)}`);
    const env = Object.entries(spec.env ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    env.forEach(([name, value], i) => lines.push(`      ${i === 0 ? "env    :" : "        "} ${showEnv(name, value)}`));
  } else {
    lines.push(`      url    : ${pc.yellow(oneLine(redactUrl(spec.url ?? "")))}`);
    const headers = Object.keys(spec.headers ?? {}).sort();
    if (headers.length) lines.push(`      headers: ${headers.map((k) => `${oneLine(k)}=***`).join(", ")}`);
  }
  return lines;
}

export async function collectConsent(
  specs: ServerSpec[],
  baseline: Baseline,
  opts: ConsentOptions,
  out: (line?: string) => void,
): Promise<ConsentResult> {
  const result: ConsentResult = { allowed: [], declined: [], unasked: [], trustedChanged: false };
  const canAsk = opts.confirmLaunch !== undefined || (!opts.json && process.stdin.isTTY === true);
  let headerShown = false;

  for (const spec of specs) {
    if (opts.trustProjectConfigs || !needsConsent(spec, baseline)) {
      result.allowed.push(spec);
      continue;
    }
    if (!headerShown) {
      out(pc.bold("This folder's config wants to start MCP servers. Review each one:"));
      headerShown = true;
    }
    out(`\n    ${pc.cyan(oneLine(spec.id))}`);
    for (const line of describeLaunch(spec)) out(line);

    if (!canAsk) {
      out(pc.dim("      Not started: cannot ask here. Use --trust-project-configs if you trust this folder."));
      result.declined.push(spec);
      result.unasked.push(spec);
      continue;
    }
    const verb = spec.transport === "stdio" ? "start" : "connect to";
    const ok = await (opts.confirmLaunch ?? ttyConfirm)(`      Let LeoNetGuard ${verb} it?`);
    if (ok) {
      (baseline.trusted ??= {})[spec.id] = consentHash(spec);
      result.trustedChanged = true;
      result.allowed.push(spec);
    } else {
      out(pc.yellow("      Declined: it will not be started."));
      result.declined.push(spec);
    }
  }
  if (headerShown) out();
  return result;
}
