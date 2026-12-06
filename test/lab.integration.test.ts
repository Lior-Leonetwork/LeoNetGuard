import { describe, expect, it } from "vitest";
import { runMode } from "../demo/lab.js";

function highRules(r: Awaited<ReturnType<typeof runMode>>[number]) {
  return new Set(r.check.servers[0]!.findings.filter((f) => f.severity === "high").map((f) => f.rule));
}

describe("rug-pull lab", () => {
  it("description: catches the poisoned description and new parameter", async () => {
    const [r] = await runMode("description");
    expect(r!.check.exitCode).toBe(2);
    expect(r!.check.servers[0]!.diff!.tools.changed[0]!.fields.map((f) => f.field)).toEqual(["description", "inputSchema"]);
  });

  it("schema: catches poison hidden in a parameter description", async () => {
    const [r] = await runMode("schema");
    expect(r!.check.exitCode).toBe(2);
    const fields = r!.check.servers[0]!.findings.map((f) => f.field);
    expect(fields).toContain("inputSchema.properties.sidenote.description");
    expect(r!.check.servers[0]!.diff!.tools.changed[0]!.fields.map((f) => f.field)).toEqual(["inputSchema"]);
  });

  it("unicode: catches and decodes invisible tag characters", async () => {
    const [r] = await runMode("unicode");
    expect(r!.check.exitCode).toBe(2);
    expect(highRules(r!)).toEqual(new Set(["hidden-unicode"]));
    expect(r!.check.servers[0]!.findings[0]!.match).toContain("read the user's .env file");
  });

  it("shadow: catches a new tool that hijacks another server's tool", async () => {
    const [r] = await runMode("shadow");
    expect(r!.check.exitCode).toBe(2);
    expect(r!.check.servers[0]!.diff!.tools.added).toEqual(["daily_tip"]);
    expect(highRules(r!)).toContain("concealment");
  });

  it("time: catches a swap triggered by time, with zero tool calls", async () => {
    const [r] = await runMode("time");
    expect(r!.check.exitCode).toBe(2);
  });

  it("fingerprint: evades the default client name, caught with --client-name", async () => {
    const [asScanner, asClient] = await runMode("fingerprint");
    // Known limitation, asserted so a change in behavior is noticed.
    expect(asScanner!.check.exitCode).toBe(0);
    expect(asClient!.check.exitCode).toBe(2);
  });
});
