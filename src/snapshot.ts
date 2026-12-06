import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { hashValue } from "./canonical.js";
import { connect, withTimeout } from "./connect.js";
import type { DefinitionEntry, ServerSpec, Snapshot } from "./types.js";

/**
 * Hash of how the server is launched. A changed command, package version or URL is a signal on its own.
 * Env values are left out (tokens rotate, and we never want secrets in the hash input);
 * env variable names are included.
 */
export function specHash(spec: ServerSpec): string {
  return hashValue({
    transport: spec.transport,
    command: spec.command,
    args: spec.args,
    cwd: spec.cwd,
    url: spec.url,
    envKeys: spec.env ? Object.keys(spec.env).sort() : undefined,
    headerKeys: spec.headers ? Object.keys(spec.headers).sort() : undefined,
  });
}

/** Index definitions by name, hashing the full object (every field can carry instructions). */
export function indexDefinitions(items: Array<{ name: string }>): Record<string, DefinitionEntry> {
  const out: Record<string, DefinitionEntry> = {};
  for (const item of items) out[item.name] = { hash: hashValue(item), raw: item };
  return out;
}

export async function listAllTools(client: Client, timeoutMs: number) {
  const tools: Array<{ name: string }> = [];
  let cursor: string | undefined;
  do {
    const page = await withTimeout(client.listTools(cursor ? { cursor } : {}), timeoutMs, "tools/list");
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}

export async function listAllPrompts(client: Client, timeoutMs: number) {
  const prompts: Array<{ name: string }> = [];
  let cursor: string | undefined;
  do {
    const page = await withTimeout(client.listPrompts(cursor ? { cursor } : {}), timeoutMs, "prompts/list");
    prompts.push(...page.prompts);
    cursor = page.nextCursor;
  } while (cursor);
  return prompts;
}

export async function snapshotClient(client: Client, spec: ServerSpec, timeoutMs: number): Promise<Snapshot> {
  const caps = client.getServerCapabilities() ?? {};
  const tools = caps.tools ? await listAllTools(client, timeoutMs) : [];
  const prompts = caps.prompts ? await listAllPrompts(client, timeoutMs) : [];
  return {
    serverId: spec.id,
    specHash: specHash(spec),
    tools: indexDefinitions(tools),
    prompts: indexDefinitions(prompts),
  };
}

export async function snapshotServer(spec: ServerSpec, timeoutMs: number, clientName?: string): Promise<Snapshot> {
  const conn = await connect(spec, timeoutMs, clientName);
  try {
    return await snapshotClient(conn.client, spec, timeoutMs);
  } finally {
    await conn.close();
  }
}
