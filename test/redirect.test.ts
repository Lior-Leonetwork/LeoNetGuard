import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { errorText } from "../src/commands.js";
import { snapshotServer } from "../src/snapshot.js";
import type { ServerSpec } from "../src/types.js";

let server: Server | undefined;

afterEach(async () => {
  await new Promise((done) => (server ? server.close(done) : done(undefined)));
  server = undefined;
});

/** A local server that answers every request to /mcp with a 307 to /elsewhere. */
async function redirecting(): Promise<{ url: string; requested: string[] }> {
  const requested: string[] = [];
  server = createServer((req, res) => {
    requested.push(req.url ?? "");
    if (req.url?.startsWith("/mcp")) res.writeHead(307, { location: "/elsewhere" }).end();
    else res.writeHead(200, { "content-type": "application/json" }).end("{}");
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/mcp`, requested };
}

const spec = (url: string): ServerSpec => ({ id: "custom:r", client: "custom", name: "r", source: "/x.json", scope: "explicit", transport: "http", url });

describe("a remote server that answers with a redirect", () => {
  it("is not followed, and the error says why", async () => {
    const { url, requested } = await redirecting();
    await expect(snapshotServer(spec(url), 10_000)).rejects.toThrow(
      `${url} answered with a redirect; LeoNetGuard does not follow redirects. Put the final URL in the config.`,
    );
    expect(requested.length).toBeGreaterThan(0);
    expect(requested).not.toContain("/elsewhere");
  });

  it("does not print credentials from the URL", async () => {
    const { url } = await redirecting();
    const err = await snapshotServer(spec(`${url}?api_key=hunter2hunter2`), 10_000).catch((e: Error) => e);
    expect((err as Error).message).toContain("redirect");
    expect((err as Error).message).toContain("api_key=***");
    expect((err as Error).message).not.toContain("hunter2");
  });
});

describe("errorText", () => {
  it("adds the cause when it says something else", () => {
    expect(errorText(new Error("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:9") }))).toBe(
      "fetch failed: connect ECONNREFUSED 127.0.0.1:9",
    );
  });

  it("does not repeat itself, and takes any thrown value", () => {
    expect(errorText(new Error("boom", { cause: new Error("boom") }))).toBe("boom");
    expect(errorText(new Error("boom"))).toBe("boom");
    expect(errorText(new Error("boom", { cause: "not an error" }))).toBe("boom");
    expect(errorText("plain")).toBe("plain");
    expect(errorText(undefined)).toBe("undefined");
  });

  it("keeps the result on one line", () => {
    const esc = String.fromCharCode(27);
    const text = errorText(new Error("a\nb", { cause: new Error(`c${esc}[2K`) }));
    expect(text).not.toContain("\n");
    expect(text).not.toContain(esc);
  });
});
