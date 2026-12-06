import { describe, expect, it } from "vitest";
import type { ApproveOptions } from "../src/commands.js";
import { buildProgram } from "../src/program.js";

interface Call {
  command: string;
  names?: string[];
  opts: ApproveOptions;
}

/** Parse a command line with stand-in commands, so nothing is discovered or started. */
async function parse(...argv: string[]): Promise<Call> {
  const calls: Call[] = [];
  const record = (command: string) => async (opts: ApproveOptions) => (calls.push({ command, opts }), { exitCode: 0 });
  const program = buildProgram({
    init: record("init"),
    check: record("check"),
    scan: record("scan"),
    approve: async (names, opts) => (calls.push({ command: "approve", names, opts }), { exitCode: 0 }),
  });
  for (const cmd of [program, ...program.commands]) {
    cmd.exitOverride();
    cmd.configureOutput({ writeErr: () => {}, writeOut: () => {} });
  }
  const before = process.exitCode;
  try {
    await program.parseAsync(argv, { from: "user" });
  } finally {
    process.exitCode = before;
  }
  expect(calls).toHaveLength(1);
  return calls[0]!;
}

describe("--config", () => {
  it("takes one value, so a server name after it is still a server name", async () => {
    const call = await parse("approve", "-c", "f.json", "weather", "--yes");
    expect(call.names).toEqual(["weather"]);
    expect(call.opts.configs).toEqual(["f.json"]);
    expect(call.opts.yes).toBe(true);
  });

  it("works after the server name too", async () => {
    const call = await parse("approve", "weather", "other", "--config", "f.json");
    expect(call.names).toEqual(["weather", "other"]);
    expect(call.opts.configs).toEqual(["f.json"]);
  });

  it("can be repeated", async () => {
    expect((await parse("scan", "-c", "a.json", "-c", "b.json")).opts.configs).toEqual(["a.json", "b.json"]);
    expect((await parse("check", "--config=a.json", "--config", "b.json")).opts.configs).toEqual(["a.json", "b.json"]);
  });

  it("is absent when not given, and not shared between runs", async () => {
    await parse("scan", "-c", "a.json");
    expect((await parse("scan")).opts.configs).toBeUndefined();
  });
});

describe("--client", () => {
  it("takes one value and can be repeated", async () => {
    const call = await parse("approve", "--client", "cursor", "weather", "--client", "vscode");
    expect(call.names).toEqual(["weather"]);
    expect(call.opts.clients).toEqual(["cursor", "vscode"]);
  });

  it("rejects an unknown client", async () => {
    await expect(parse("scan", "--client", "emacs")).rejects.toThrow(/claude-desktop, cursor, claude-code, vscode/);
  });
});

describe("--timeout", () => {
  it("defaults to 30 seconds and accepts a number of milliseconds", async () => {
    expect((await parse("scan")).opts.timeoutMs).toBe(30_000);
    expect((await parse("scan", "-t", "5000")).opts.timeoutMs).toBe(5000);
  });

  it("rejects values that are not a positive number", async () => {
    for (const bad of ["abc", "0", "-5", "", "10s", "NaN", "Infinity"]) {
      await expect(parse("scan", `--timeout=${bad}`), bad).rejects.toThrow(/timeout.*positive number of milliseconds/s);
    }
  });
});
