import { isSecretFlag, looksSecret } from "../redact.js";
import type { Finding, ServerSpec } from "../types.js";

const RUNNERS = new Set(["npx", "bunx", "uvx", "pipx"]);

/** A value after a secret flag counts only if it is a real literal: not a ${VAR} reference, not a path. */
function plausibleSecret(value: string): boolean {
  return value.length >= 12 && !/[\\/]/.test(value) && !value.startsWith("$");
}

/** Names of the flags (or positions) that hold a plaintext secret. Never the values. */
function secretLocations(args: string[]): string[] {
  const found: string[] = [];
  args.forEach((arg, i) => {
    const isFlag = arg.startsWith("-");
    const eq = isFlag ? arg.indexOf("=") : -1;
    if (eq > 0) {
      const flag = arg.slice(0, eq);
      const value = arg.slice(eq + 1);
      if (looksSecret(value) || (isSecretFlag(flag) && plausibleSecret(value))) found.push(flag);
      return;
    }
    if (isFlag) return;
    const prev = i > 0 ? args[i - 1]! : "";
    const afterSecretFlag = prev.startsWith("-") && !prev.includes("=") && isSecretFlag(prev);
    if (afterSecretFlag && (looksSecret(arg) || plausibleSecret(arg))) found.push(prev);
    else if (!afterSecretFlag && looksSecret(arg)) found.push(`argument ${i + 1}`);
  });
  return found;
}

/** The package a runner (npx, uvx...) would fetch, if it is not pinned to a version. */
function unpinnedPackage(spec: ServerSpec): string | null {
  const tokens = [spec.command ?? "", ...(spec.args ?? [])];
  const runnerAt = tokens.findIndex((t) =>
    RUNNERS.has(
      (t.split(/[\\/]/).pop() ?? "").toLowerCase().replace(/\.(cmd|exe|ps1)$/, ""),
    ),
  );
  if (runnerAt < 0) return null;
  const pkg = tokens.slice(runnerAt + 1).find((t) => !t.startsWith("-") && t !== "run");
  if (!pkg) return null;
  const at = pkg.lastIndexOf("@");
  const version = at > 0 ? pkg.slice(at + 1) : pkg.includes("==") ? (pkg.split("==")[1] ?? "") : "";
  return /^\d/.test(version) ? null : pkg;
}

/** Findings about how a server is launched, independent of what it serves. */
export function configFindings(spec: ServerSpec): Finding[] {
  if (spec.transport !== "stdio") return [];
  const base = { serverId: spec.id, kind: "config" as const, name: spec.name, field: "launch command" };
  const findings: Finding[] = [];

  for (const where of secretLocations(spec.args ?? [])) {
    findings.push({
      ...base,
      rule: "secret-in-config",
      severity: "medium",
      message: "Secret in plain text in the launch command: anything that can read the config can read it",
      match: where,
    });
  }

  const pkg = unpinnedPackage(spec);
  if (pkg) {
    findings.push({
      ...base,
      rule: "unpinned-package",
      severity: "low",
      message: "Package is not pinned to a version: it can change without this config changing",
      match: pkg,
    });
  }
  return findings;
}
