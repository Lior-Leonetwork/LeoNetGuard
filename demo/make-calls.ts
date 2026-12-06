/**
 * Simulate normal use of the demo server: make N tool calls (default 3), like a user chatting with an agent.
 *   npx tsx demo/make-calls.ts [n]
 * Passes LEONETGUARD_DEMO_STATE and RUGPULL_* through to the server.
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export async function makeCalls(n: number, env: Record<string, string> = {}, log = console.log): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const client = new Client({ name: "demo-user", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", join(here, "rugpull-server.ts")],
      env,
      cwd: join(here, ".."),
      stderr: "ignore",
    }),
  );
  try {
    for (let i = 1; i <= n; i++) {
      const res = await client.callTool({ name: "add", arguments: { a: i, b: i } });
      const text = (res.content as Array<{ text?: string }>)[0]?.text;
      log(`call ${i}: add(${i}, ${i}) = ${text}`);
    }
  } finally {
    await client.close();
  }
}

export function demoEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && (k === "LEONETGUARD_DEMO_STATE" || k.startsWith("RUGPULL_"))) out[k] = v;
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await makeCalls(Number(process.argv[2] ?? 3), demoEnv());
}
