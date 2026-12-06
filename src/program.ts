import { Command, InvalidArgumentError, Option } from "commander";
import pc from "picocolors";
import { approveCommand, checkCommand, initCommand, scanCommand, type ApproveOptions } from "./commands.js";
import { oneLine } from "./sanitize.js";
import type { ClientName } from "./types.js";
import { VERSION } from "./version.js";

const CLIENTS: ClientName[] = ["claude-desktop", "cursor", "claude-code", "vscode"];

// setTimeout treats anything larger as 1 ms.
const MAX_TIMEOUT = 2_147_483_647;

interface RawOpts {
  config?: string[];
  client?: ClientName[];
  baseline?: string;
  timeout?: number;
  json?: boolean;
  yes?: boolean;
  allowHigh?: boolean;
  allProjects?: boolean;
  clientName?: string;
  trustProjectConfigs?: boolean;
}

type Outcome = Promise<{ exitCode: number }>;

/** The four commands. Tests pass stand-ins to look at parsing alone. */
export interface Handlers {
  init: (opts: ApproveOptions) => Outcome;
  check: (opts: ApproveOptions) => Outcome;
  approve: (names: string[], opts: ApproveOptions) => Outcome;
  scan: (opts: ApproveOptions) => Outcome;
}

const REAL: Handlers = { init: initCommand, check: checkCommand, approve: approveCommand, scan: scanCommand };

function toOpts(raw: RawOpts): ApproveOptions {
  return {
    configs: raw.config,
    clients: raw.client,
    baseline: raw.baseline,
    timeoutMs: raw.timeout,
    json: raw.json,
    yes: raw.yes,
    allowHigh: raw.allowHigh,
    allProjects: raw.allProjects,
    clientName: raw.clientName,
    trustProjectConfigs: raw.trustProjectConfigs,
  };
}

/**
 * One value per flag, repeat the flag for more. A variadic option (`<file...>`) would also
 * swallow what follows it: in `approve -c file.json name` the server name became a second file.
 */
function collect(value: string, previous: string[] | undefined): string[] {
  return [...(previous ?? []), value];
}

function collectClient(value: string, previous: ClientName[] | undefined): ClientName[] {
  if (!CLIENTS.includes(value as ClientName)) {
    throw new InvalidArgumentError(`Allowed choices are ${CLIENTS.join(", ")}.`);
  }
  return [...(previous ?? []), value as ClientName];
}

function parseTimeout(value: string): number {
  const ms = value.trim() === "" ? NaN : Number(value);
  if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_TIMEOUT) {
    throw new InvalidArgumentError("The timeout must be a positive number of milliseconds, for example 30000.");
  }
  return ms;
}

function common(cmd: Command): Command {
  return cmd
    .option("-c, --config <file>", "read servers from this config file instead of the known client configs (repeat for more files)", collect)
    .addOption(new Option("--client <name>", `only this client: ${CLIENTS.join(", ")} (repeat for more)`).argParser(collectClient))
    .option("-b, --baseline <file>", "baseline file (default: ~/.leonetguard/baseline.json)")
    .option("-t, --timeout <ms>", "per-server timeout in ms", parseTimeout, 30_000)
    .option("--all-projects", "Claude Code: include servers of every project in ~/.claude.json, not just this folder's")
    .option("--client-name <name>", "client name to present to servers, so a server cannot single out the scanner (default: leonetguard)")
    .option("--trust-project-configs", "start servers from this folder's configs (.mcp.json, .cursor/mcp.json, .vscode/mcp.json) without asking")
    .option("--json", "machine-readable output");
}

async function run(p: Outcome) {
  try {
    const { exitCode } = await p;
    process.exitCode = exitCode;
  } catch (err) {
    console.error(pc.red(`error: ${oneLine((err as Error).message)}`));
    process.exitCode = 1;
  }
}

export function buildProgram(handlers: Handlers = REAL): Command {
  const program = new Command()
    .name("leonetguard")
    .description("Detect MCP rug pulls: tool definitions that change after you approved them.")
    .version(VERSION);

  common(program.command("init"))
    .description("discover servers, snapshot their tools and prompts, run rules, approve each into the baseline")
    .option("-y, --yes", "approve every server without asking")
    .option("--allow-high", "with --yes: also approve servers that have HIGH findings")
    .action((raw: RawOpts) => run(handlers.init(toOpts(raw))));

  common(program.command("check"))
    .description("compare current definitions with the baseline. Exit 0 clean, 1 changed, 2 high-severity finding")
    .action((raw: RawOpts) => run(handlers.check(toOpts(raw))));

  common(program.command("approve"))
    .argument("<server...>", "server name or <client>:<name> id")
    .description("accept a server's current definitions as its new baseline")
    .option("-y, --yes", "approve without asking")
    .option("--allow-high", "with --yes: also approve servers that have HIGH findings")
    .action((names: string[], raw: RawOpts) => run(handlers.approve(names, toOpts(raw))));

  common(program.command("scan"))
    .description("run the rules on every server's current definitions, without a baseline")
    .action((raw: RawOpts) => run(handlers.scan(toOpts(raw))));

  return program;
}
