#!/usr/bin/env node
import { Command, Option } from "commander";
import pc from "picocolors";
import { approveCommand, checkCommand, initCommand, scanCommand, type ApproveOptions } from "./commands.js";
import { oneLine } from "./sanitize.js";
import type { ClientName } from "./types.js";
import { VERSION } from "./version.js";

const CLIENTS: ClientName[] = ["claude-desktop", "cursor", "claude-code", "vscode"];

interface RawOpts {
  config?: string[];
  client?: ClientName[];
  baseline?: string;
  timeout?: string;
  json?: boolean;
  yes?: boolean;
  allowHigh?: boolean;
  allProjects?: boolean;
  clientName?: string;
  trustProjectConfigs?: boolean;
}

function toOpts(raw: RawOpts): ApproveOptions {
  return {
    configs: raw.config,
    clients: raw.client,
    baseline: raw.baseline,
    timeoutMs: raw.timeout ? Number(raw.timeout) : undefined,
    json: raw.json,
    yes: raw.yes,
    allowHigh: raw.allowHigh,
    allProjects: raw.allProjects,
    clientName: raw.clientName,
    trustProjectConfigs: raw.trustProjectConfigs,
  };
}

function common(cmd: Command): Command {
  return cmd
    .option("-c, --config <file...>", "read servers from these config files instead of the known client configs")
    .addOption(new Option("--client <name...>", "only these clients").choices(CLIENTS))
    .option("-b, --baseline <file>", "baseline file (default: ~/.leonetguard/baseline.json)")
    .option("-t, --timeout <ms>", "per-server timeout in ms", "30000")
    .option("--all-projects", "Claude Code: include servers of every project in ~/.claude.json, not just this folder's")
    .option("--client-name <name>", "client name to present to servers, so a server cannot single out the scanner (default: leonetguard)")
    .option("--trust-project-configs", "start servers from this folder's configs (.mcp.json, .cursor/mcp.json, .vscode/mcp.json) without asking")
    .option("--json", "machine-readable output");
}

async function run(p: Promise<{ exitCode: number }>) {
  try {
    const { exitCode } = await p;
    process.exitCode = exitCode;
  } catch (err) {
    console.error(pc.red(`error: ${oneLine((err as Error).message)}`));
    process.exitCode = 1;
  }
}

const program = new Command()
  .name("leonetguard")
  .description("Detect MCP rug pulls: tool definitions that change after you approved them.")
  .version(VERSION);

common(program.command("init"))
  .description("discover servers, snapshot their tools and prompts, run rules, approve each into the baseline")
  .option("-y, --yes", "approve every server without asking")
  .option("--allow-high", "with --yes: also approve servers that have HIGH findings")
  .action((raw: RawOpts) => run(initCommand(toOpts(raw))));

common(program.command("check"))
  .description("compare current definitions with the baseline. Exit 0 clean, 1 changed, 2 high-severity finding")
  .action((raw: RawOpts) => run(checkCommand(toOpts(raw))));

common(program.command("approve"))
  .argument("<server...>", "server name or <client>:<name> id")
  .description("accept a server's current definitions as its new baseline")
  .option("-y, --yes", "approve without asking")
  .option("--allow-high", "with --yes: also approve servers that have HIGH findings")
  .action((names: string[], raw: RawOpts) => run(approveCommand(names, toOpts(raw))));

common(program.command("scan"))
  .description("run the rules on every server's current definitions, without a baseline")
  .action((raw: RawOpts) => run(scanCommand(toOpts(raw))));

await program.parseAsync();
