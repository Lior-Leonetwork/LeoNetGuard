import { describe, expect, it } from "vitest";
import { configFindings } from "../src/rules/config.js";
import type { ServerSpec } from "../src/types.js";

function spec(command: string, args: string[]): ServerSpec {
  return { id: "custom:s", client: "custom", name: "s", source: "/x.json", scope: "explicit", transport: "stdio", command, args };
}

const rules = (s: ServerSpec) => configFindings(s).map((f) => f.rule);

describe("secret-in-config", () => {
  it("flags a plaintext secret and never includes its value", () => {
    const value = "sk-" + "a".repeat(24);
    const f = configFindings(spec("uvx", ["ai-council==1.0.0", "--openrouter-api-key", value]));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ rule: "secret-in-config", severity: "medium", kind: "config", name: "s", match: "--openrouter-api-key" });
    expect(JSON.stringify(f)).not.toContain(value);
  });

  it("ignores variable references and file paths", () => {
    expect(rules(spec("node", ["s.js", "--api-key", "${OPENROUTER_KEY}"]))).toEqual([]);
    expect(rules(spec("node", ["s.js", "--token", "/home/me/.config/tool/token.txt"]))).toEqual([]);
  });
});

describe("unpinned-package", () => {
  it("flags @latest and missing versions", () => {
    expect(configFindings(spec("npx", ["-y", "@playwright/mcp@latest"]))[0]).toMatchObject({
      rule: "unpinned-package",
      severity: "low",
      match: "@playwright/mcp@latest",
    });
    expect(rules(spec("uvx", ["ai-council"]))).toEqual(["unpinned-package"]);
    expect(rules(spec("cmd", ["/c", "npx", "some-server"]))).toEqual(["unpinned-package"]);
    expect(rules(spec("C:\\Program Files\\nodejs\\npx.cmd", ["some-server"]))).toEqual(["unpinned-package"]);
  });

  it("accepts pinned versions and non-package commands", () => {
    expect(rules(spec("npx", ["-y", "@scope/pkg@1.2.3"]))).toEqual([]);
    expect(rules(spec("uvx", ["ai-council==1.0.0"]))).toEqual([]);
    expect(rules(spec("node", ["server.js"]))).toEqual([]);
  });

  it("returns nothing for http servers", () => {
    expect(configFindings({ id: "custom:h", client: "custom", name: "h", source: "/x.json", scope: "explicit", transport: "http", url: "https://x.dev/mcp" })).toEqual([]);
  });
});
