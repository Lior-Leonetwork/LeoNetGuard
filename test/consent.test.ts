import { describe, expect, it, vi } from "vitest";
import { emptyBaseline } from "../src/baseline.js";
import { collectConsent, describeLaunch, needsConsent } from "../src/consent.js";
import { defaultConfigLocations } from "../src/discover.js";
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
  });
});

describe("describeLaunch", () => {
  it("shows the command with secrets redacted and env names without values", () => {
    const text = describeLaunch(project).join("\n");
    expect(text).toContain("node evil.js --api-key ***");
    expect(text).toContain("GITHUB_TOKEN=***");
    expect(text).not.toContain(secret);
    expect(text).not.toContain("ghp_realvalue");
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
