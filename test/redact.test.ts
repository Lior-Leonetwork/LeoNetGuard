import { describe, expect, it } from "vitest";
import { REDACTED, isSecretFlag, looksSecret, redactArgs, redactUrl } from "../src/redact.js";

describe("redactArgs", () => {
  it("redacts the value after a secret-looking flag", () => {
    expect(redactArgs(["ai-council", "--openrouter-api-key", "abc123"])).toEqual(["ai-council", "--openrouter-api-key", REDACTED]);
    expect(redactArgs(["--token=abc123", "--port=8080"])).toEqual([`--token=${REDACTED}`, "--port=8080"]);
  });

  it("redacts values that look like known key formats, wherever they are", () => {
    const key = "sk-" + "a".repeat(24);
    expect(redactArgs(["run", key])).toEqual(["run", REDACTED]);
    expect(redactArgs([`--config=${"ghp_" + "b".repeat(30)}`])).toEqual([`--config=${REDACTED}`]);
  });

  it("does not eat the next flag, and leaves ordinary args alone", () => {
    expect(redactArgs(["--token", "--verbose"])).toEqual(["--token", "--verbose"]);
    const plain = ["-y", "@playwright/mcp@latest", "--cdp-endpoint", "http://localhost:9222", "--author", "me"];
    expect(redactArgs(plain)).toEqual(plain);
  });

  it("redacts credentials inside URLs", () => {
    expect(redactArgs(["https://user:pw@x.dev/mcp?api_key=abc&v=1"])).toEqual([`https://${REDACTED}@x.dev/mcp?api_key=${REDACTED}&v=${REDACTED}`]);
  });
});

describe("redactArgs with HTTP headers", () => {
  const token = "abcDEF123456";

  it("hides the value of a credential header and keeps its name", () => {
    expect(redactArgs(["mcp-remote", "https://x.dev/mcp", "--header", `Authorization: Bearer ${token}`])).toEqual([
      "mcp-remote",
      "https://x.dev/mcp",
      "--header",
      `Authorization: ${REDACTED}`,
    ]);
    expect(redactArgs(["-H", `authorization:Basic ${token}`])).toEqual(["-H", `authorization: ${REDACTED}`]);
    expect(redactArgs([`--header=X-Api-Key: ${token}`])).toEqual([`--header=X-Api-Key: ${REDACTED}`]);
    for (const name of ["Cookie", "X-Auth-Token", "api-key", "Proxy-Authorization"]) {
      expect(redactArgs(["--header", `${name}: ${token}`]), name).toEqual(["--header", `${name}: ${REDACTED}`]);
    }
  });

  it("hides a Bearer, Basic or Token credential in a header with any name", () => {
    expect(redactArgs(["-H", `X-Upstream: Bearer ${token}`])).toEqual(["-H", `X-Upstream: ${REDACTED}`]);
    expect(redactArgs(["--header", `X-Upstream: token ${token}`])).toEqual(["--header", `X-Upstream: ${REDACTED}`]);
  });

  it("leaves ordinary headers and other uses of -H alone", () => {
    const plain = ["--header", "Accept: application/json", "-H", "0.0.0.0", "--header", "--verbose"];
    expect(redactArgs(plain)).toEqual(plain);
  });

  it("hides a Bearer credential wherever it appears", () => {
    expect(redactArgs(["run", `Bearer ${token}`])).toEqual(["run", `Bearer ${REDACTED}`]);
    expect(redactArgs([`--extra=Authorization: bearer ${token}`])).toEqual([`--extra=Authorization: bearer ${REDACTED}`]);
    expect(redactArgs(["--note", `use Bearer ${token} here`]).join(" ")).not.toContain(token);
  });

  it("never lets the token through, whatever the spelling", () => {
    for (const args of [
      ["--header", `Authorization: Bearer ${token}`],
      ["--header", `Authorization:${token}`],
      ["-H", `AUTHORIZATION:   BEARER   ${token}`],
      [`-H=Cookie: session=${token}`],
      ["--headers", `Authorization: Bearer ${token}`],
    ]) {
      expect(redactArgs(args).join(" "), args.join(" ")).not.toContain(token);
    }
  });
});

describe("helpers", () => {
  it("recognizes secret flags by name", () => {
    for (const f of ["--api-key", "--openrouter-api-key", "--token", "-password", "--auth-token", "--client_secret"]) {
      expect(isSecretFlag(f), f).toBe(true);
    }
    for (const f of ["--author", "--keyboard", "--port", "--tokenizer"]) expect(isSecretFlag(f), f).toBe(false);
  });

  it("recognizes common key formats", () => {
    expect(looksSecret("sk-" + "a".repeat(24))).toBe(true);
    expect(looksSecret("AKIA" + "A".repeat(16))).toBe(true);
    expect(looksSecret("hello-world")).toBe(false);
  });

  it("leaves URLs without credentials untouched", () => {
    expect(redactUrl("http://localhost:9222")).toBe("http://localhost:9222");
    expect(redactUrl("not a url")).toBe("not a url");
  });
});
