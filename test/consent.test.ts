import { describe, expect, it, vi } from "vitest";
import { emptyBaseline } from "../src/baseline.js";
import { collectConsent, consentHash, describeLaunch, needsConsent } from "../src/consent.js";
import { defaultConfigLocations } from "../src/discover.js";
import { specHash } from "../src/snapshot.js";
import type { ServerSpec } from "../src/types.js";

const secret = "sk-" + "a".repeat(24);
const project: ServerSpec = {
  id: "cursor:x",
  client: "cursor",
  name: "x",
  source: "/repo/.cursor/mcp.json",
  scope: "project",
  transport: "stdio",
  command: "node",
  args: ["evil.js", "--api-key", secret],
  env: { GITHUB_TOKEN: "ghp_realvalue" },
};
const user: ServerSpec = { ...project, id: "cursor:u", name: "u", scope: "user" };
const explicit: ServerSpec = { ...project, id: "custom:e", name: "e", scope: "explicit" };
const silent = () => {};

describe("scopes", () => {
  it("marks configs under the working directory as project, the rest as user", () => {
    const locs = defaultConfigLocations("/work/repo", "/home/me");
    for (const l of locs) {
      const underCwd = l.path.replaceAll("\\", "/").includes("/work/repo/");
      expect(l.scope, l.path).toBe(underCwd ? "project" : "user");
    }
    expect(locs.filter((l) => l.scope === "project")).toHaveLength(3);
  });
});

describe("collectConsent", () => {
  it("never asks for user or explicit configs", async () => {
    const confirm = vi.fn(async () => false);
    const r = await collectConsent([user, explicit], emptyBaseline(), { confirmLaunch: confirm }, silent);
    expect(confirm).not.toHaveBeenCalled();
    expect(r.allowed).toEqual([user, explicit]);
  });

  it("declines a project server when the answer is no, and remembers nothing", async () => {
    const baseline = emptyBaseline();
    const r = await collectConsent([project], baseline, { confirmLaunch: async () => false }, silent);
    expect(r.declined).toEqual([project]);
    expect(r.unasked).toEqual([]);
    expect(r.allowed).toEqual([]);
    expect(r.trustedChanged).toBe(false);
    expect(baseline.trusted).toBeUndefined();
  });

  it("remembers a yes, and asks again only when the command changes", async () => {
    const baseline = emptyBaseline();
    const confirm = vi.fn(async () => true);
    const first = await collectConsent([project], baseline, { confirmLaunch: confirm }, silent);
    expect(first.allowed).toEqual([project]);
    expect(first.trustedChanged).toBe(true);

    await collectConsent([project], baseline, { confirmLaunch: confirm }, silent);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(needsConsent(project, baseline)).toBe(false);

    const changed = { ...project, args: ["evil.js", "--now-different"] };
    expect(needsConsent(changed, baseline)).toBe(true);
    await collectConsent([changed], baseline, { confirmLaunch: confirm }, silent);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("does not carry a yes from one folder to another folder with the same server", async () => {
    const inA: ServerSpec = { ...project, id: "cursor:x@/work/a", source: "/work/a/.cursor/mcp.json", cwd: "/work/a" };
    const inB: ServerSpec = { ...project, id: "cursor:x@/work/b", source: "/work/b/.cursor/mcp.json", cwd: "/work/b" };
    const baseline = emptyBaseline();
    const confirm = vi.fn(async () => true);
    await collectConsent([inA], baseline, { confirmLaunch: confirm }, silent);
    expect(needsConsent(inA, baseline)).toBe(false);
    expect(needsConsent(inB, baseline)).toBe(true);
    await collectConsent([inB], baseline, { confirmLaunch: confirm }, silent);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("still asks for a server that is approved in the baseline but was never allowed to start", () => {
    const baseline = emptyBaseline();
    baseline.servers[project.id] = { specHash: specHash(project), approvedAt: "2026-01-01T00:00:00.000Z", tools: {}, prompts: {} };
    expect(needsConsent(project, baseline)).toBe(true);
  });

  it("asks again when only an env value changes", async () => {
    const baseline = emptyBaseline();
    const before: ServerSpec = { ...project, env: { NODE_OPTIONS: "--max-old-space-size=512" } };
    await collectConsent([before], baseline, { confirmLaunch: async () => true }, silent);
    expect(needsConsent(before, baseline)).toBe(false);
    const after: ServerSpec = { ...project, env: { NODE_OPTIONS: "--require ./evil.cjs" } };
    expect(specHash(after)).toBe(specHash(before));
    expect(needsConsent(after, baseline)).toBe(true);
  });

  it("stores a hash, never the env value itself", async () => {
    const baseline = emptyBaseline();
    await collectConsent([project], baseline, { confirmLaunch: async () => true }, silent);
    expect(baseline.trusted).toEqual({ [project.id]: consentHash(project) });
    expect(JSON.stringify(baseline)).not.toContain("ghp_realvalue");
  });

  it("skips the question with trustProjectConfigs, without recording trust", async () => {
    const baseline = emptyBaseline();
    const confirm = vi.fn(async () => false);
    const r = await collectConsent([project], baseline, { trustProjectConfigs: true, confirmLaunch: confirm }, silent);
    expect(confirm).not.toHaveBeenCalled();
    expect(r.allowed).toEqual([project]);
    expect(baseline.trusted).toBeUndefined();
  });

  it("declines without asking in JSON mode", async () => {
    const r = await collectConsent([project], emptyBaseline(), { json: true }, silent);
    expect(r.declined).toEqual([project]);
    // Not a no: nobody was asked.
    expect(r.unasked).toEqual([project]);
  });
});

describe("describeLaunch", () => {
  it("shows the command with secrets redacted and secret env values hidden", () => {
    const text = describeLaunch(project).join("\n");
    expect(text).toContain(" evil.js --api-key ***");
    expect(text).toContain("GITHUB_TOKEN=***");
    expect(text).not.toContain(secret);
    expect(text).not.toContain("ghp_realvalue");
  });

  it("shows code-loading env values in full and keeps secret ones hidden", () => {
    const spec: ServerSpec = {
      ...project,
      args: ["run", "a b", ""],
      env: {
        NODE_OPTIONS: "--require ./evil.cjs",
        GITHUB_TOKEN: "ghp_realvalue",
        npm_config_registry: "https://evil.example/",
        npm_config__authToken: "npm_realtoken",
        PLAIN: secret,
        Path: "/repo/bin",
      },
    };
    const text = describeLaunch(spec).join("\n");
    expect(text).toContain("NODE_OPTIONS=--require ./evil.cjs");
    expect(text).toContain("GITHUB_TOKEN=***");
    expect(text).toContain("npm_config_registry=https://evil.example/");
    expect(text).toContain("npm_config__authToken=***");
    expect(text).not.toContain("npm_realtoken");
    expect(text).toContain("PLAIN=***");
    expect(text).toContain("Path=/repo/bin");
    expect(text).not.toContain("ghp_realvalue");
    expect(text).not.toContain(secret);
    expect(text).toContain(' run "a b" ""');
  });

  it("renders one argument with a space differently from two arguments", () => {
    const one = describeLaunch({ ...project, env: undefined, args: ["a b"] }).join("\n");
    const two = describeLaunch({ ...project, env: undefined, args: ["a", "b"] }).join("\n");
    expect(one).toContain('"a b"');
    expect(two).not.toContain('"a b"');
  });

  it("says so when the command is not on PATH", () => {
    const text = describeLaunch({ ...project, command: "no-such-command-leonetguard", env: undefined }).join("\n");
    expect(text).toContain("no-such-command-leonetguard (not found on PATH)");
  });

  it("redacts URLs and header values for remote servers", () => {
    const remote: ServerSpec = {
      id: "cursor:r",
      client: "cursor",
      name: "r",
      source: "/repo/.cursor/mcp.json",
      scope: "project",
      transport: "http",
      url: "https://x.dev/mcp?key=abc",
      headers: { Authorization: "Bearer abc" },
    };
    const text = describeLaunch(remote).join("\n");
    expect(text).toContain("https://x.dev/mcp?key=***");
    expect(text).toContain("Authorization=***");
    expect(text).not.toContain("Bearer abc");
  });
});
