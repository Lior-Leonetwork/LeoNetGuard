import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { assertSafeDestination } from "./net.js";
import { redactUrl } from "./redact.js";
import { launchCwd, launchPath, resolveCommand } from "./resolve.js";
import type { ServerSpec } from "./types.js";
import { VERSION } from "./version.js";

export interface Connection {
  client: Client;
  close: () => Promise<void>;
}

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** fetch reports a refused redirect as "fetch failed", with the reason only in the cause chain. */
function mentionsRedirect(err: unknown): boolean {
  let e = err;
  for (let depth = 0; e && depth < 5; depth++) {
    if (/redirect/i.test(e instanceof Error ? e.message : String(e))) return true;
    e = e instanceof Error ? e.cause : undefined;
  }
  return false;
}

/**
 * Open an MCP client session to one server.
 * stdio servers get only the SDK's safe default environment plus the env from their own config,
 * the same as an MCP client would give them. Their stderr is discarded.
 * The command is looked up on PATH only and the working directory is never inherited from us,
 * so nothing is picked up from the folder LeoNetGuard was started in.
 */
export async function connect(spec: ServerSpec, timeoutMs: number, clientName = "leonetguard"): Promise<Connection> {
  const client = new Client({ name: clientName, version: VERSION }, { capabilities: {} });

  if (spec.transport === "http") await withTimeout(assertSafeDestination(spec.url!), timeoutMs, `Resolving ${spec.id}`);

  const transport =
    spec.transport === "stdio"
      ? new StdioClientTransport({
          command: resolveCommand(spec.command!, launchPath(spec)),
          args: spec.args ?? [],
          env: spec.env,
          cwd: launchCwd(spec),
          stderr: "ignore",
        })
      : new StreamableHTTPClientTransport(new URL(spec.url!), {
          requestInit: { headers: spec.headers, redirect: "error" },
        });

  try {
    await withTimeout(client.connect(transport), timeoutMs, `Connecting to ${spec.id}`);
  } catch (err) {
    await transport.close().catch(() => {});
    if (spec.transport === "http" && mentionsRedirect(err)) {
      throw new Error(
        `${redactUrl(spec.url!)} answered with a redirect; LeoNetGuard does not follow redirects. Put the final URL in the config.`,
      );
    }
    throw err;
  }

  return {
    client,
    close: async () => {
      await client.close().catch(() => {});
    },
  };
}
