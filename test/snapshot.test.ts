import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it } from "vitest";
import { MAX_PAGES, listAllPrompts, listAllTools } from "../src/snapshot.js";

function fakeClient(pages: number | "endless") {
  let served = 0;
  const page = (key: "tools" | "prompts") => async () => {
    served++;
    const more = pages === "endless" || served < pages;
    return { [key]: [{ name: `item${served}` }], nextCursor: more ? `c${served}` : undefined };
  };
  return { listTools: page("tools"), listPrompts: page("prompts") } as unknown as Client;
}

describe("pagination", () => {
  it("collects every page of a normal server", async () => {
    expect(await listAllTools(fakeClient(3), 1000)).toHaveLength(3);
    expect(await listAllPrompts(fakeClient(2), 1000)).toHaveLength(2);
  });

  it("stops a server that never ends its list", async () => {
    await expect(listAllTools(fakeClient("endless"), 1000)).rejects.toThrow(`more than ${MAX_PAGES} pages`);
    await expect(listAllPrompts(fakeClient("endless"), 1000)).rejects.toThrow(`more than ${MAX_PAGES} pages`);
  });

  it("puts one deadline on the whole list, not on each page", async () => {
    let served = 0;
    const slow = async () => {
      served++;
      await new Promise((r) => setTimeout(r, 20));
      return { tools: [{ name: `t${served}` }], prompts: [{ name: `p${served}` }], nextCursor: `c${served}` };
    };
    const client = { listTools: slow, listPrompts: slow } as unknown as Client;
    await expect(listAllTools(client, 300)).rejects.toThrow(/tools\/list timed out after 300 ms \(\d+ pages fetched\)/);
    expect(served).toBeLessThan(MAX_PAGES / 2);
  });
});
