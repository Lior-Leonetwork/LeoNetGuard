import pc from "picocolors";
import { ttyConfirm } from "./prompt.js";
import { redactArgs, redactUrl } from "./redact.js";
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
  declined: ServerSpec[];
  /** True when baseline.trusted gained an entry and the baseline must be saved */
  trustedChanged: boolean;
}

/**
 * Only servers from configs in the working directory need consent: those can arrive with a
 * cloned repo. Already approved or already allowed with the same launch command: no question.
 */
export function needsConsent(spec: ServerSpec, baseline: Baseline): boolean {
  if (spec.scope !== "project") return false;
  const hash = specHash(spec);
  return baseline.servers[spec.id]?.specHash !== hash && baseline.trusted?.[spec.id] !== hash;
}

/** What would run, safe to print: secrets redacted, env and header values never shown. */
export function describeLaunch(spec: ServerSpec): string[] {
  const lines = [`      config : ${oneLine(spec.source)}`];
  if (spec.transport === "stdio") {
    const command = [spec.command ?? "", ...redactArgs(spec.args ?? [])].join(" ");
    lines.push(`      command: ${pc.yellow(oneLine(command))}`);
    if (spec.cwd) lines.push(`      cwd    : ${oneLine(spec.cwd)}`);
    const env = Object.keys(spec.env ?? {}).sort();
    if (env.length) lines.push(`      env    : ${env.map((k) => `${oneLine(k)}=***`).join(", ")}`);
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
  const result: ConsentResult = { allowed: [], declined: [], trustedChanged: false };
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
      continue;
    }
    const verb = spec.transport === "stdio" ? "start" : "connect to";
    const ok = await (opts.confirmLaunch ?? ttyConfirm)(`      Let LeoNetGuard ${verb} it?`);
    if (ok) {
      (baseline.trusted ??= {})[spec.id] = specHash(spec);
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
