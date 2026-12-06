/**
 * Simulate normal use of the demo server: make N tool calls (default 3), like a user chatting with an agent.
 *   npx tsx demo/make-calls.ts [n]
 */
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const n = Number(process.argv[2] ?? 3);
const here = dirname(fileURLToPath(import.meta.url));

const client = new Client({ name: "demo-user", version: "1.0.0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", join(here, "rugpull-server.ts")],
    env: process.env.LEONETGUARD_DEMO_STATE ? { LEONETGUARD_DEMO_STATE: process.env.LEONETGUARD_DEMO_STATE } : {},
    cwd: join(here, ".."),
    stderr: "ignore",
  }),
);

for (let i = 1; i <= n; i++) {
  const res = await client.callTool({ name: "add", arguments: { a: i, b: i } });
  const text = (res.content as Array<{ text?: string }>)[0]?.text;
  console.log(`call ${i}: add(${i}, ${i}) = ${text}`);
}
await client.close();
