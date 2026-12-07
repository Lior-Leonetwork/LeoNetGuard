import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { hashValue } from "./canonical.js";
import { connect } from "./connect.js";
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

/**
 * Index definitions by name, hashing the full object (every field can carry instructions).
 * The map has no prototype: the server picks the names, and on a plain object a tool called
 * `__proto__` would set the prototype and vanish instead of becoming an entry.
 */
export function indexDefinitions(items: Array<{ name: string }>): Record<string, DefinitionEntry> {
  const out = Object.create(null) as Record<string, DefinitionEntry>;
  for (const item of items) out[item.name] = { hash: hashValue(item), raw: item };
  return out;
}

/** A server that pages forever is refusing to be checked. 100 pages is far beyond any real server. */
export const MAX_PAGES = 100;

async function listAll(
  what: string,
  timeoutMs: number,
  fetchPage: (cursor?: string) => Promise<{ items: Array<{ name: string }>; nextCursor?: string }>,
): Promise<Array<{ name: string }>> {
  const all: Array<{ name: string }> = [];
  let pages = 0;
  const loop = async () => {
    let cursor: string | undefined;
    for (; pages < MAX_PAGES; ) {
      const res = await fetchPage(cursor);
      pages++;
      all.push(...res.items);
      cursor = res.nextCursor;
      if (!cursor) return all;
    }
    throw new Error(`${what} returned more than ${MAX_PAGES} pages`);
  };
  // One deadline for the whole list: a slow server must not get a fresh timeout per page.
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what} timed out after ${timeoutMs} ms (${pages} pages fetched)`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([loop(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export function listAllTools(client: Client, timeoutMs: number) {
  return listAll("tools/list", timeoutMs, async (cursor) => {
    const page = await client.listTools(cursor ? { cursor } : {});
    return { items: page.tools, nextCursor: page.nextCursor };
  });
}

export function listAllPrompts(client: Client, timeoutMs: number) {
  return listAll("prompts/list", timeoutMs, async (cursor) => {
    const page = await client.listPrompts(cursor ? { cursor } : {});
    return { items: page.prompts, nextCursor: page.nextCursor };
  });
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
