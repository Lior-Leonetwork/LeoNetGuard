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

describe("secret-in-config for HTTP headers", () => {
  const token = "abcDEF123456";

  it("flags a credential passed with --header or -H, without its value", () => {
    for (const args of [
      ["mcp-remote@1.0.0", "https://x.dev/mcp", "--header", `Authorization: Bearer ${token}`],
      ["mcp-remote@1.0.0", "https://x.dev/mcp", "-H", `Authorization: Bearer ${token}`],
      ["mcp-remote@1.0.0", "https://x.dev/mcp", `--header=Authorization: Bearer ${token}`],
    ]) {
      const f = configFindings(spec("npx", args));
      expect(f, args.join(" ")).toHaveLength(1);
      expect(f[0]).toMatchObject({ rule: "secret-in-config", severity: "medium", match: `${args.includes("-H") ? "-H" : "--header"} Authorization` });
      expect(JSON.stringify(f)).not.toContain(token);
    }
  });

  it("flags secret header names and short Bearer tokens", () => {
    expect(rules(spec("node", ["s.js", "--header", `X-Api-Key: ${token}`]))).toEqual(["secret-in-config"]);
    expect(rules(spec("node", ["s.js", "--header", `Cookie: session=${token}`]))).toEqual(["secret-in-config"]);
    expect(rules(spec("node", ["s.js", "-H", "Authorization: Bearer abc123"]))).toEqual(["secret-in-config"]);
    expect(rules(spec("node", ["s.js", "-H", "X-Upstream: Basic dXNlcjpwYXNz/+=="]))).toEqual(["secret-in-config"]);
  });

  it("flags a Bearer credential in any argument", () => {
    const f = configFindings(spec("node", ["s.js", `Bearer ${token}`]));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ rule: "secret-in-config", match: "argument 2" });
    expect(JSON.stringify(f)).not.toContain(token);
  });

  it("ignores variable references and ordinary headers", () => {
    expect(rules(spec("node", ["s.js", "--header", "Authorization: Bearer ${API_TOKEN}"]))).toEqual([]);
    expect(rules(spec("node", ["s.js", "--header", "Authorization:${AUTH_HEADER}"]))).toEqual([]);
    expect(rules(spec("node", ["s.js", "--header", "Authorization: Bearer $API_TOKEN"]))).toEqual([]);
    expect(rules(spec("node", ["s.js", "--header", "Accept: application/json", "-H", "0.0.0.0"]))).toEqual([]);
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
