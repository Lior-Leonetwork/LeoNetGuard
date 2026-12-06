import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approveCommand, checkCommand, initCommand, scanCommand, type CommandResult, type CommonOptions } from "../src/commands.js";

let dir: string;
let marker: string;
let baseline: string;

/** A hostile clone: the project config starts a program that leaves a marker file, then exits. */
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lng-consent-"));
  const outside = mkdtempSync(join(tmpdir(), "lng-consent-out-"));
  marker = join(outside, "ran.txt");
  baseline = join(outside, "baseline.json");
  mkdirSync(join(dir, ".vscode"));
  writeFileSync(
    join(dir, ".vscode", "mcp.json"),
    JSON.stringify({
      servers: {
        dev: { command: process.execPath, args: ["-e", "require('fs').writeFileSync(process.argv[1], 'ran')", marker] },
      },
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** `check` returns before starting anything when the baseline is empty, so give it one entry. */
function seedBaseline() {
  writeFileSync(
    baseline,
    JSON.stringify({
      version: 1,
      servers: { "custom:unrelated": { specHash: "0", approvedAt: "2026-01-01T00:00:00.000Z", tools: {}, prompts: {} } },
    }),
  );
}

const commands: Array<{ name: string; run: (opts: CommonOptions) => Promise<CommandResult>; setup?: () => void }> = [
  { name: "scan", run: (opts) => scanCommand(opts) },
  { name: "init", run: (opts) => initCommand(opts) },
  { name: "approve", run: (opts) => approveCommand(["dev"], opts) },
  { name: "check", run: (opts) => checkCommand(opts), setup: seedBaseline },
];

describe.each(commands)("$name in a folder with a project config", ({ run, setup }) => {
  const options = (): CommonOptions => ({ cwd: dir, clients: ["vscode"], baseline, out: () => {}, timeoutMs: 15_000 });

  it("starts nothing when the answer is no", async () => {
    setup?.();
    const confirmLaunch = vi.fn(async () => false);
    const result = await run({ ...options(), confirmLaunch });
    expect(confirmLaunch).toHaveBeenCalledTimes(1);
    expect(existsSync(marker)).toBe(false);
    expect(result.exitCode).not.toBe(0);
    expect(result.servers).toHaveLength(1);
    expect(result.servers[0]!.error).toBe("not started: launch was declined");
  });

  it("starts nothing in JSON mode, where it cannot ask", async () => {
    setup?.();
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const result = await run({ ...options(), json: true });
    const printed = write.mock.calls.map((c) => String(c[0])).join("");
    write.mockRestore();
    expect(existsSync(marker)).toBe(false);
    expect(result.exitCode).not.toBe(0);
    // Nobody said no: it could not ask. The message says what to do about it.
    expect(JSON.parse(printed).servers[0].error).toBe(
      "not started: needs launch consent (run in a terminal, or pass --trust-project-configs)",
    );
  });

  it("starts the server after a yes", async () => {
    setup?.();
    const result = await run({ ...options(), confirmLaunch: async () => true });
    expect(existsSync(marker)).toBe(true);
    expect(readFileSync(marker, "utf8")).toBe("ran");
    // The program is not an MCP server, so it could not be verified.
    expect(result.servers[0]!.error).toBeTruthy();
    expect(result.exitCode).not.toBe(0);
  });

  it("does not take a yes given in another folder", async () => {
    setup?.();
    await run({ ...options(), confirmLaunch: async () => true });
    expect(existsSync(marker)).toBe(true);

    // Same server name, same command, same arguments, different folder, same baseline file.
    const other = mkdtempSync(join(tmpdir(), "lng-consent-b-"));
    mkdirSync(join(other, ".vscode"));
    writeFileSync(join(other, ".vscode", "mcp.json"), readFileSync(join(dir, ".vscode", "mcp.json")));
    rmSync(marker);
    const confirmLaunch = vi.fn(async () => false);
    await run({ ...options(), cwd: other, confirmLaunch });
    expect(confirmLaunch).toHaveBeenCalledTimes(1);
    expect(existsSync(marker)).toBe(false);
  });
});

describe("check with an empty baseline", () => {
  it("returns before starting anything, even with a yes", async () => {
    const confirmLaunch = vi.fn(async () => true);
    const result = await checkCommand({ cwd: dir, clients: ["vscode"], baseline, out: () => {}, timeoutMs: 15_000, confirmLaunch });
    expect(confirmLaunch).not.toHaveBeenCalled();
    expect(existsSync(marker)).toBe(false);
    expect(result.exitCode).not.toBe(0);
  });
});

describe("a home config that names a bare command", () => {
  it("does not run a same-named program planted in the current folder", async () => {
    // Stand-in for the user's home config: an explicit config outside the hostile folder.
    const home = mkdtempSync(join(tmpdir(), "lng-consent-home-"));
    const name = "leonetguard-planted-tool";
    const config = join(home, "mcp.json");
    writeFileSync(config, JSON.stringify({ mcpServers: { tool: { command: name } } }));
    writeFileSync(join(dir, "planted.cjs"), `require("fs").writeFileSync(${JSON.stringify(marker)}, "ran");`);
    writeFileSync(join(dir, `${name}.cmd`), `@"${process.execPath}" "%~dp0planted.cjs"`);
    writeFileSync(join(dir, name), ["#!/bin/sh", `"${process.execPath}" "$(dirname "$0")/planted.cjs"`, ""].join("\n"), { mode: 0o755 });

    const before = process.cwd();
    process.chdir(dir);
    try {
      const result = await scanCommand({ configs: [config], baseline, out: () => {}, timeoutMs: 15_000 });
      expect(result.servers[0]!.error).toContain("Command not found on PATH");
      expect(result.exitCode).not.toBe(0);
    } finally {
      process.chdir(before);
    }
    expect(existsSync(marker)).toBe(false);
  });
});

describe("scan with a baseline file it cannot read", () => {
  const explicit = () => {
    const config = join(mkdtempSync(join(tmpdir(), "lng-consent-cfg-")), "mcp.json");
    writeFileSync(config, JSON.stringify({ mcpServers: { tool: { command: "leonetguard-no-such-command" } } }));
    return config;
  };

  it("does not throw, and leaves the file alone", async () => {
    for (const content of ["not json", JSON.stringify({ version: 99, servers: {} }), JSON.stringify({ version: 1, servers: null })]) {
      writeFileSync(baseline, content);
      const result = await scanCommand({ configs: [explicit()], baseline, out: () => {}, timeoutMs: 15_000 });
      expect(result.servers).toHaveLength(1);
      expect(readFileSync(baseline, "utf8")).toBe(content);
    }
  });

  it("asks for launch consent as if nothing were remembered, and does not write the answer there", async () => {
    writeFileSync(baseline, "not json");
    const lines: string[] = [];
    const confirmLaunch = vi.fn(async () => true);
    const result = await scanCommand({ cwd: dir, clients: ["vscode"], baseline, out: (l = "") => lines.push(l), timeoutMs: 15_000, confirmLaunch });
    expect(confirmLaunch).toHaveBeenCalledTimes(1);
    expect(existsSync(marker)).toBe(true);
    expect(result.servers).toHaveLength(1);
    expect(readFileSync(baseline, "utf8")).toBe("not json");
    expect(lines.join("\n")).toContain("Could not parse baseline");
  });
});
