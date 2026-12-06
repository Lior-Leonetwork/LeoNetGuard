import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { oneLine } from "./sanitize.js";
import type { ClientName, ConfigScope, ServerSpec } from "./types.js";

export interface ConfigLocation {
  client: ClientName;
  path: string;
  /** Top-level key holding the server map */
  key: "mcpServers" | "servers";
  scope: ConfigScope;
}

/** Known client config files for the current platform and working directory. */
export function defaultConfigLocations(cwd = process.cwd(), home = homedir()): ConfigLocation[] {
  const locs: ConfigLocation[] = [];
  const appData = process.env.APPDATA ?? join(home, "AppData", "Roaming");

  // Claude Desktop
  if (process.platform === "win32") {
    locs.push({ client: "claude-desktop", path: join(appData, "Claude", "claude_desktop_config.json"), key: "mcpServers", scope: "user" });
  } else if (process.platform === "darwin") {
    locs.push({
      client: "claude-desktop",
      path: join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
      key: "mcpServers",
      scope: "user",
    });
  } else {
    locs.push({ client: "claude-desktop", path: join(home, ".config", "Claude", "claude_desktop_config.json"), key: "mcpServers", scope: "user" });
  }

  // Cursor: global and project
  locs.push({ client: "cursor", path: join(home, ".cursor", "mcp.json"), key: "mcpServers", scope: "user" });
  locs.push({ client: "cursor", path: join(cwd, ".cursor", "mcp.json"), key: "mcpServers", scope: "project" });

  // Claude Code: user config and project .mcp.json
  locs.push({ client: "claude-code", path: join(home, ".claude.json"), key: "mcpServers", scope: "user" });
  locs.push({ client: "claude-code", path: join(cwd, ".mcp.json"), key: "mcpServers", scope: "project" });

  // VS Code: workspace
  locs.push({ client: "vscode", path: join(cwd, ".vscode", "mcp.json"), key: "servers", scope: "project" });

  // Started in the home folder, "this folder's config" and "the user's config" can be one file
  // (~/.cursor/mcp.json). It is the user's own: keep the user entry, drop the project one.
  const key = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
  const userPaths = new Set(locs.filter((l) => l.scope === "user").map((l) => key(l.path)));
  return locs.filter((l) => l.scope !== "project" || !userPaths.has(key(l.path)));
}

/**
 * The folder as it is spelled on disk. `cd c:\work\app` and `cd C:\Work\App` are one folder on
 * Windows and macOS; a project id built from the typed text would differ and ask for consent again.
 */
export function realFolder(dir: string): string {
  const abs = resolve(dir);
  try {
    return realpathSync.native(abs);
  } catch {
    return abs;
  }
}

function asStringRecord(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (typeof val === "string") out[k] = val;
  return out;
}

/** Turn one entry of a `mcpServers` / `servers` map into a ServerSpec, or null if unusable. */
export function parseServerEntry(
  client: ClientName,
  name: string,
  entry: unknown,
  source: string,
  scope: ConfigScope = "user",
): ServerSpec | null {
  if (!entry || typeof entry !== "object") return null;
  const e = entry as Record<string, unknown>;
  if (e.disabled === true) return null;
  const safeName = oneLine(name);
  const base = { id: `${client}:${safeName}`, client, name: safeName, source, scope };

  if (typeof e.command === "string") {
    const cwd = typeof e.cwd === "string" ? (isAbsolute(e.cwd) ? e.cwd : resolve(dirname(source), e.cwd)) : undefined;
    return {
      ...base,
      transport: "stdio",
      command: e.command,
      args: Array.isArray(e.args) ? e.args.filter((a): a is string => typeof a === "string") : [],
      env: asStringRecord(e.env),
      cwd,
    };
  }
  const url = typeof e.url === "string" ? e.url : typeof e.serverUrl === "string" ? e.serverUrl : undefined;
  if (url) {
    return { ...base, transport: "http", url, headers: asStringRecord(e.headers) };
  }
  return null;
}

function serverMap(json: unknown, key: string): Record<string, unknown> {
  if (!json || typeof json !== "object") return {};
  const m = (json as Record<string, unknown>)[key];
  return m && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, unknown>) : {};
}

/** Read one config file. Missing files return []; malformed files throw. */
export function readConfig(loc: ConfigLocation, cwd = process.cwd(), allProjects = false): ServerSpec[] {
  if (!existsSync(loc.path)) return [];
  const text = readFileSync(loc.path, "utf8");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new Error(`Could not parse ${loc.path}: ${(err as Error).message}`);
  }

  const specs: ServerSpec[] = [];
  for (const [name, entry] of Object.entries(serverMap(json, loc.key))) {
    const spec = parseServerEntry(loc.client, name, entry, loc.path, loc.scope);
    if (!spec) continue;
    if (loc.scope === "project") {
      // The folder is part of the id (and, through cwd, of the launch hash): the same server
      // name and command in another folder is another server, with its own consent and approval.
      const folder = realFolder(cwd);
      spec.id = `${loc.client}:${spec.name}@${oneLine(folder.replaceAll("\\", "/"))}`;
      if (spec.transport === "stdio" && !spec.cwd) spec.cwd = folder;
    }
    specs.push(spec);
  }

  // ~/.claude.json also holds per-project servers under projects[<path>].mcpServers.
  // By default only the current directory's; with allProjects, every project's.
  // Ids carry the project path so the same server name in two projects never collides.
  // For the current folder the path is spelled as for project configs (see realFolder), so a
  // local-scope server and a .mcp.json server of the same name get the same id.
  if (loc.client === "claude-code" && loc.path.endsWith(".claude.json")) {
    const projects = serverMap(json, "projects");
    const here = realFolder(cwd);
    for (const [projPath, proj] of Object.entries(projects)) {
      const isCwd =
        realFolder(projPath) === here ||
        (process.platform === "win32" && resolve(projPath).toLowerCase() === resolve(cwd).toLowerCase());
      if (!isCwd && !allProjects) continue;
      const folder = isCwd ? here : projPath;
      for (const [name, entry] of Object.entries(serverMap(proj, "mcpServers"))) {
        const spec = parseServerEntry(loc.client, name, entry, loc.path, loc.scope);
        if (!spec) continue;
        spec.id = `claude-code:${spec.name}@${oneLine(folder.replaceAll("\\", "/"))}`;
        // Claude Code starts project servers in the project directory.
        if (spec.transport === "stdio" && !spec.cwd && existsSync(folder)) spec.cwd = folder;
        specs.push(spec);
      }
    }
  }
  return specs;
}

/** A user-supplied config file: accepts either `mcpServers` or `servers`. */
export function customLocation(path: string): ConfigLocation {
  const abs = resolve(path);
  if (!existsSync(abs)) throw new Error(`Config file not found: ${abs}`);
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`Could not parse ${abs}: ${(err as Error).message}`);
  }
  return { client: "custom", path: abs, key: json.servers && !json.mcpServers ? "servers" : "mcpServers", scope: "explicit" };
}

export interface DiscoverOptions {
  configs?: string[];
  clients?: ClientName[];
  cwd?: string;
  /** Home folder to look for user configs in (tests). Default: the real one. */
  home?: string;
  /** Include Claude Code servers of every project in ~/.claude.json, not just the current directory's */
  allProjects?: boolean;
}

export interface DiscoverResult {
  servers: ServerSpec[];
  errors: string[];
}

export function discover(opts: DiscoverOptions = {}): DiscoverResult {
  const cwd = opts.cwd ?? process.cwd();
  const servers: ServerSpec[] = [];
  const errors: string[] = [];
  const locs: ConfigLocation[] = [];
  if (opts.configs?.length) {
    for (const c of opts.configs) {
      try {
        locs.push(customLocation(c));
      } catch (err) {
        errors.push(oneLine((err as Error).message));
      }
    }
  } else {
    locs.push(...defaultConfigLocations(cwd, opts.home).filter((l) => !opts.clients?.length || opts.clients.includes(l.client)));
  }
  for (const loc of locs) {
    try {
      for (const spec of readConfig(loc, cwd, opts.allProjects)) {
        // Two entries with one id. Claude Code's local scope (~/.claude.json, projects[<folder>])
        // and the folder's .mcp.json can both define a name: Claude Code uses the local one, and
        // it is the user's own, so the project entry is dropped. Otherwise the one read later wins.
        const at = servers.findIndex((s) => s.id === spec.id);
        if (at >= 0) {
          if (spec.scope === "project" && servers[at]!.scope === "user") continue;
          servers.splice(at, 1);
        }
        servers.push(spec);
      }
    } catch (err) {
      errors.push(oneLine((err as Error).message));
    }
  }
  return { servers, errors };
}
