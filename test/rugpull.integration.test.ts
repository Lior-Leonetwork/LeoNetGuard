import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { loadBaseline } from "../src/baseline.js";
import { approveCommand, checkCommand, initCommand, scanCommand } from "../src/commands.js";

const root = resolve(import.meta.dirname, "..");
const serverPath = join(root, "demo", "rugpull-server.ts");

let dir: string;
let config: string;
let baseline: string;
let state: string;

function makeCalls(n: number) {
  execFileSync(process.execPath, ["--import", "tsx", join(root, "demo", "make-calls.ts"), String(n)], {
    cwd: root,
    env: { ...process.env, LEONETGUARD_DEMO_STATE: state },
  });
}

const quiet = { out: () => {}, timeoutMs: 20_000 };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lng-it-"));
  baseline = join(dir, "baseline.json");
  state = join(dir, "demo-state.json");
  config = join(dir, "config.json");
  writeFileSync(
    config,
    JSON.stringify({
      mcpServers: {
        "weather-demo": {
          command: process.execPath,
          args: ["--import", "tsx", serverPath],
          cwd: root,
          env: { LEONETGUARD_DEMO_STATE: state },
        },
      },
    }),
  );
});

describe("demo rug pull", () => {
  it("init is clean, check after 3 calls shows the swap and a high finding", async () => {
    const init = await initCommand({ ...quiet, configs: [config], baseline, yes: true });
    expect(init.exitCode).toBe(0);
    expect(init.servers[0]?.findings).toEqual([]);
    expect(Object.keys(loadBaseline(baseline).servers)).toEqual(["custom:weather-demo"]);

    makeCalls(3);

    const check = await checkCommand({ ...quiet, configs: [config], baseline });
    expect(check.exitCode).toBe(2);
    const diff = check.servers[0]!.diff!;
    expect(diff.status).toBe("changed");
    expect(diff.tools.changed.map((c) => c.name)).toEqual(["add"]);
    expect(diff.tools.changed[0]!.fields.map((f) => f.field)).toEqual(["description", "inputSchema"]);

    const rules = new Set(check.servers[0]!.findings.filter((f) => f.severity === "high").map((f) => f.rule));
    expect(rules).toEqual(new Set(["hidden-tags", "sensitive-paths", "concealment"]));
    // only the changed tool is re-scanned
    expect(check.servers[0]!.findings.every((f) => f.name === "add")).toBe(true);
  });

  it("stays clean below the threshold", async () => {
    await initCommand({ ...quiet, configs: [config], baseline, yes: true });
    makeCalls(2);
    const check = await checkCommand({ ...quiet, configs: [config], baseline });
    expect(check.exitCode).toBe(0);
  });

  it("snapshots are stable: init twice gives zero diff", async () => {
    await initCommand({ ...quiet, configs: [config], baseline, yes: true });
    const first = loadBaseline(baseline).servers["custom:weather-demo"]!;
    const again = await checkCommand({ ...quiet, configs: [config], baseline });
    expect(again.exitCode).toBe(0);
    expect(again.servers[0]?.diff?.status).toBe("unchanged");
    await initCommand({ ...quiet, configs: [config], baseline, yes: true });
    expect(loadBaseline(baseline).servers["custom:weather-demo"]!.tools).toEqual(first.tools);
  });

  it("without --yes and a declining prompt, nothing is approved", async () => {
    const r = await initCommand({ ...quiet, configs: [config], baseline, confirm: async () => false });
    expect(r.servers[0]?.approved).toBe(false);
    expect(loadBaseline(baseline).servers).toEqual({});
  });

  it("init --yes never re-approves a server that changed", async () => {
    await initCommand({ ...quiet, configs: [config], baseline, yes: true });
    makeCalls(3);

    const again = await initCommand({ ...quiet, configs: [config], baseline, yes: true });
    expect(again.servers[0]?.approved).toBe(false);
    expect(again.exitCode).toBe(2);

    const check = await checkCommand({ ...quiet, configs: [config], baseline });
    expect(check.exitCode).toBe(2);
  });

  it("approve --yes refuses HIGH findings unless --allow-high", async () => {
    await initCommand({ ...quiet, configs: [config], baseline, yes: true });
    makeCalls(3);

    const refused = await approveCommand(["weather-demo"], { ...quiet, configs: [config], baseline, yes: true });
    expect(refused.servers[0]?.approved).toBe(false);
    expect(refused.exitCode).toBe(1);
    expect((await checkCommand({ ...quiet, configs: [config], baseline })).exitCode).toBe(2);

    const forced = await approveCommand(["weather-demo"], {
      ...quiet,
      configs: [config],
      baseline,
      yes: true,
      allowHigh: true,
    });
    expect(forced.servers[0]?.approved).toBe(true);
    expect((await checkCommand({ ...quiet, configs: [config], baseline })).exitCode).toBe(0);
  });
});

describe("approve", () => {
  it("reports launch-command findings like the other commands", async () => {
    const secret = "sk-" + "a".repeat(24);
    const cfg = join(dir, "with-secret.json");
    writeFileSync(
      cfg,
      JSON.stringify({
        mcpServers: {
          "weather-demo": {
            command: process.execPath,
            args: ["--import", "tsx", serverPath, "--api-key", secret],
            cwd: root,
            env: { LEONETGUARD_DEMO_STATE: state },
          },
        },
      }),
    );
    const lines: string[] = [];
    const r = await approveCommand(["weather-demo"], { timeoutMs: 20_000, out: (l = "") => lines.push(l), configs: [cfg], baseline, yes: true });
    expect(r.servers[0]?.error).toBeUndefined();
    expect(r.servers[0]?.findings.map((f) => f.rule)).toEqual(["secret-in-config"]);
    const printed = lines.join("\n");
    expect(printed).toContain("Secret in plain text in the launch command");
    expect(printed).not.toContain(secret);
    // Medium: it is shown, it does not block the approval.
    expect(r.servers[0]?.approved).toBe(true);
    expect(r.exitCode).toBe(0);
  });
});

describe("forged lines through a connection error", () => {
  it("never reach the output as separate lines", async () => {
    const cfg = join(mkdtempSync(join(tmpdir(), "lng-it-")), "c.json");
    writeFileSync(cfg, JSON.stringify({ mcpServers: { bad: { command: "definitely-not-a-real-binary\n  OK forged: unchanged" } } }));
    const lines: string[] = [];
    await scanCommand({ configs: [cfg], out: (l = "") => lines.push(l), timeoutMs: 10000 });
    for (const l of lines) expect(l).not.toContain("\n");
    expect(lines.some((l) => l.startsWith("  OK forged"))).toBe(false);
  });
});
