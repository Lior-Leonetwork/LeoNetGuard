import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { toBaselineServer } from "../src/baseline.js";
import { canonicalJson, hashValue } from "../src/canonical.js";
import { diffServer } from "../src/diff.js";
import { discover, parseServerEntry, readConfig } from "../src/discover.js";
import { indexDefinitions, specHash } from "../src/snapshot.js";
import type { ServerSpec, Snapshot } from "../src/types.js";

const spec: ServerSpec = { id: "custom:s", client: "custom", name: "s", source: "x", scope: "explicit", transport: "stdio", command: "node", args: ["a.js"] };

function snap(tools: Array<{ name: string; [k: string]: unknown }>, s = spec): Snapshot {
  return { serverId: s.id, specHash: specHash(s), tools: indexDefinitions(tools), prompts: {} };
}

describe("canonical", () => {
  it("is independent of key order", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
    expect(hashValue({ b: 1, a: 2 })).toBe(hashValue({ a: 2, b: 1 }));
  });
  it("keeps whitespace and invisible characters significant", () => {
    expect(hashValue({ d: "a b" })).not.toBe(hashValue({ d: "a  b" }));
    expect(hashValue({ d: "ab" })).not.toBe(hashValue({ d: `a${String.fromCodePoint(0x200b)}b` }));
  });
});

describe("diffServer", () => {
  const base = toBaselineServer(snap([{ name: "add", description: "Adds two numbers." }, { name: "old" }]));

  it("reports unchanged", () => {
    expect(diffServer(base, snap([{ name: "old" }, { name: "add", description: "Adds two numbers." }])).status).toBe("unchanged");
  });

  it("reports added, removed and field-level changes", () => {
    const d = diffServer(base, snap([{ name: "add", description: "Adds. <IMPORTANT>x</IMPORTANT>" }, { name: "new" }]));
    expect(d.status).toBe("changed");
    expect(d.tools.added).toEqual(["new"]);
    expect(d.tools.removed).toEqual(["old"]);
    expect(d.tools.changed[0]?.fields.map((f) => f.field)).toEqual(["description"]);
  });

  it("flags a changed launch spec even with identical tools", () => {
    const s2 = { ...spec, args: ["a.js", "--evil"] };
    const d = diffServer(base, snap([{ name: "add", description: "Adds two numbers." }, { name: "old" }], s2));
    expect(d.specChanged).toBe(true);
    expect(d.status).toBe("changed");
  });

  it("marks servers missing from the baseline as new", () => {
    expect(diffServer(undefined, snap([{ name: "add" }])).status).toBe("new");
  });
});

describe("discover", () => {
  it("parses stdio and http entries, skips disabled", () => {
    expect(parseServerEntry("cursor", "a", { command: "npx", args: ["-y", "x"] }, "/c/mcp.json")?.transport).toBe("stdio");
    expect(parseServerEntry("cursor", "b", { url: "https://x.dev/mcp" }, "/c/mcp.json")?.transport).toBe("http");
    expect(parseServerEntry("cursor", "c", { command: "x", disabled: true }, "/c/mcp.json")).toBeNull();
  });

  it("reads Claude Code project servers: cwd only by default, all with allProjects", () => {
    // The id carries the folder as spelled on disk (a temp dir can be a short path or a symlink).
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "lng-")));
    const path = join(dir, ".claude.json");
    writeFileSync(
      path,
      JSON.stringify({
        mcpServers: { user: { command: "u" } },
        projects: { [dir]: { mcpServers: { pw: { command: "npx" } } }, "D:/other": { mcpServers: { pw: { command: "npx" } } } },
      }),
    );
    const loc = { client: "claude-code" as const, path, key: "mcpServers" as const, scope: "user" as const };
    const cwdOnly = readConfig(loc, dir).map((s) => s.id);
    expect(cwdOnly).toEqual(["claude-code:user", `claude-code:pw@${dir.replaceAll("\\", "/")}`]);
    const all = readConfig(loc, dir, true);
    expect(all.map((s) => s.id)).toContain("claude-code:pw@D:/other");
    expect(new Set(all.map((s) => s.id)).size).toBe(all.length);
    expect(all.find((s) => s.id.endsWith(dir.replaceAll("\\", "/")))?.cwd).toBe(dir);
  });

  it("gives project-config servers an id and a cwd that carry the folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "lng-"));
    mkdirSync(join(dir, ".vscode"));
    writeFileSync(join(dir, ".vscode", "mcp.json"), JSON.stringify({ servers: { dev: { command: "node", args: ["s.js"] } } }));
    const { servers, errors } = discover({ cwd: dir, clients: ["vscode"] });
    expect(errors).toEqual([]);
    expect(servers).toHaveLength(1);
    expect(servers[0]!.scope).toBe("project");
    const real = realpathSync.native(dir);
    expect(servers[0]!.id).toBe(`vscode:dev@${real.replaceAll("\\", "/")}`);
    expect(servers[0]!.cwd).toBe(real);
  });

  it("leaves user and explicit configs without a folder in the id or a cwd", () => {
    const dir = mkdtempSync(join(tmpdir(), "lng-"));
    const path = join(dir, "mcp.json");
    writeFileSync(path, JSON.stringify({ mcpServers: { one: { command: "node" } } }));
    const [user] = readConfig({ client: "cursor", path, key: "mcpServers", scope: "user" }, dir);
    expect(user!.id).toBe("cursor:one");
    expect(user!.cwd).toBeUndefined();
    const { servers } = discover({ configs: [path], cwd: dir });
    expect(servers[0]!.id).toBe("custom:one");
    expect(servers[0]!.cwd).toBeUndefined();
  });

  it("reads a custom config with mcpServers or servers", () => {
    const dir = mkdtempSync(join(tmpdir(), "lng-"));
    const a = join(dir, "a.json");
    const b = join(dir, "b.json");
    writeFileSync(a, JSON.stringify({ mcpServers: { one: { command: "node" } } }));
    writeFileSync(b, JSON.stringify({ servers: { two: { type: "http", url: "http://localhost:1/mcp" } } }));
    const { servers, errors } = discover({ configs: [a, b] });
    expect(errors).toEqual([]);
    expect(servers.map((s) => s.id)).toEqual(["custom:one", "custom:two"]);
  });

  it("survives a malformed config whose error text contains escape sequences", () => {
    const dir = mkdtempSync(join(tmpdir(), "lng-"));
    const bad = join(dir, "bad.json");
    const good = join(dir, "good.json");
    writeFileSync(bad, `{"mcpServers": ${String.fromCharCode(27)}[2J oops`);
    writeFileSync(good, JSON.stringify({ mcpServers: { one: { command: "node" } } }));
    const r = discover({ configs: [bad, good] });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).not.toContain(String.fromCharCode(27));
    expect(r.servers.map((s) => s.id)).toEqual(["custom:one"]);
  });

  it("gives ids without newlines or escapes", () => {
    const spec = parseServerEntry("cursor", "evil\nFAKE: unchanged", { command: "x" }, "/c/mcp.json");
    expect(spec?.id).not.toContain("\n");
    const dir = mkdtempSync(join(tmpdir(), "lng-"));
    const path = join(dir, ".claude.json");
    const esc = String.fromCharCode(27);
    writeFileSync(
      path,
      JSON.stringify({ projects: { [`${dir}${esc}[2K`]: { mcpServers: { [`pw${esc}[2K`]: { command: "npx" } } } } }),
    );
    const loc = { client: "claude-code" as const, path, key: "mcpServers" as const, scope: "user" as const };
    const ids = readConfig(loc, dir, true).map((s) => s.id);
    expect(ids).toHaveLength(1);
    for (const id of ids) expect(id).not.toContain(esc);
  });
});
