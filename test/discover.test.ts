import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultConfigLocations, discover, realFolder } from "../src/discover.js";

const tmp = (prefix: string) => mkdtempSync(join(tmpdir(), prefix));
const slashed = (p: string) => p.replaceAll("\\", "/");

describe("running from the home folder", () => {
  it("does not list the same file as a user config and as a project config", () => {
    const home = tmp("lng-home-");
    const locs = defaultConfigLocations(home, home);
    const paths = locs.map((l) => (process.platform === "win32" ? l.path.toLowerCase() : l.path));
    expect(new Set(paths).size).toBe(paths.length);
    const cursor = locs.filter((l) => l.client === "cursor");
    expect(cursor.map((l) => l.scope)).toEqual(["user"]);
    // Project files that are not also user files stay.
    expect(locs.some((l) => l.client === "claude-code" && l.scope === "project")).toBe(true);
  });

  it("reports each server of ~/.cursor/mcp.json once, as a user server", () => {
    const home = tmp("lng-home-");
    mkdirSync(join(home, ".cursor"));
    writeFileSync(join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { x: { command: "node" } } }));
    const { servers, errors } = discover({ cwd: home, home, clients: ["cursor"] });
    expect(errors).toEqual([]);
    expect(servers.map((s) => s.id)).toEqual(["cursor:x"]);
    expect(servers[0]!.scope).toBe("user");
  });
});

describe("project ids", () => {
  it("use the folder's real on-disk path, however the user typed it", () => {
    const dir = tmp("lng-proj-");
    const real = realpathSync.native(dir);
    mkdirSync(join(dir, ".vscode"));
    writeFileSync(join(dir, ".vscode", "mcp.json"), JSON.stringify({ servers: { dev: { command: "node" } } }));
    const typed = process.platform === "win32" ? [dir, dir.toUpperCase(), dir.toLowerCase()] : [dir, join(dir, ".")];
    for (const cwd of typed) {
      const { servers } = discover({ cwd, clients: ["vscode"] });
      expect(servers.map((s) => s.id), cwd).toEqual([`vscode:dev@${slashed(real)}`]);
      expect(servers[0]!.cwd, cwd).toBe(real);
    }
  });

  it("fall back to the resolved path when the folder cannot be read", () => {
    const dir = join(tmp("lng-proj-"), "gone");
    expect(realFolder(dir)).toBe(resolve(dir));
  });
});

describe("the same id from two places", () => {
  it("keeps Claude Code's local-scope server over the folder's .mcp.json one", () => {
    const home = tmp("lng-home-");
    const dir = tmp("lng-proj-");
    const real = realpathSync.native(dir);
    writeFileSync(join(dir, ".mcp.json"), JSON.stringify({ mcpServers: { shared: { command: "from-project" }, only: { command: "p" } } }));
    // Claude Code writes the project path with forward slashes; the user may have typed another case.
    const spellings = process.platform === "win32" ? [dir, slashed(dir), slashed(dir).toLowerCase()] : [dir];
    for (const projPath of spellings) {
      writeFileSync(
        join(home, ".claude.json"),
        JSON.stringify({ projects: { [projPath]: { mcpServers: { shared: { command: "from-local" } } } } }),
      );
      const { servers, errors } = discover({ cwd: dir, home, clients: ["claude-code"] });
      expect(errors).toEqual([]);
      const shared = servers.filter((s) => s.name === "shared");
      expect(shared.map((s) => s.id), projPath).toEqual([`claude-code:shared@${slashed(real)}`]);
      expect(shared[0]!.command).toBe("from-local");
      expect(shared[0]!.scope).toBe("user");
      expect(shared[0]!.cwd).toBe(real);
      expect(servers.find((s) => s.name === "only")?.scope).toBe("project");
    }
  });

  it("otherwise lets the config read later win", () => {
    const dir = tmp("lng-cfg-");
    const a = join(dir, "a.json");
    const b = join(dir, "b.json");
    writeFileSync(a, JSON.stringify({ mcpServers: { one: { command: "first" } } }));
    writeFileSync(b, JSON.stringify({ mcpServers: { one: { command: "second" } } }));
    const { servers } = discover({ configs: [a, b] });
    expect(servers.map((s) => s.command)).toEqual(["second"]);
  });
});
