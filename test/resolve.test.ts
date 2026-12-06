import { homedir } from "node:os";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { launchCwd, launchPath, resolveCommand } from "../src/resolve.js";
import type { ServerSpec } from "../src/types.js";

/** A fake file system. Windows file names are compared without regard to case, as Windows does. */
function only(files: string[], ignoreCase = false) {
  const norm = (f: string) => (ignoreCase ? f.toLowerCase() : f);
  const set = new Set(files.map(norm));
  return (file: string) => set.has(norm(file));
}

describe("resolveCommand on win32", () => {
  const win = { platform: "win32" as const, pathExt: ".COM;.EXE;.BAT;.CMD" };

  it("finds a bare name on PATH, trying the PATHEXT extensions", () => {
    const found = resolveCommand("npx", "C:\\tools;C:\\Windows", { ...win, exists: only(["C:\\tools\\npx.cmd"], true) });
    expect(found.toLowerCase()).toBe("c:\\tools\\npx.cmd");
  });

  it("uses the default extensions when PATHEXT is not given", () => {
    const found = resolveCommand("npx", "C:\\tools;C:\\Windows", { platform: "win32", pathExt: "", exists: only(["C:\\tools\\npx.cmd"], true) });
    expect(found.toLowerCase()).toBe("c:\\tools\\npx.cmd");
  });

  it("takes the first PATH directory that has it", () => {
    const exists = only(["C:\\Windows\\npx.exe", "C:\\tools\\npx.cmd"], true);
    expect(resolveCommand("npx", "C:\\tools;C:\\Windows", { ...win, exists }).toLowerCase()).toBe("c:\\tools\\npx.cmd");
  });

  it("tries a name that already has an extension as given", () => {
    const exists = only(["C:\\tools\\node.exe"], true);
    expect(resolveCommand("node.exe", "C:\\tools", { ...win, exists })).toBe("C:\\tools\\node.exe");
  });

  it("throws when the name is nowhere on PATH, even if the current directory has it", () => {
    const cwdOnly = only(["npx.cmd", ".\\npx.cmd", "D:\\hostile-repo\\npx.cmd"], true);
    expect(() => resolveCommand("npx", "C:\\tools;C:\\Windows", { ...win, exists: cwdOnly })).toThrow("Command not found on PATH: npx");
  });

  it("never searches an empty or relative PATH entry", () => {
    const asked: string[] = [];
    const exists = (file: string) => {
      asked.push(file);
      return /^(\.\\)?npx\.cmd$/i.test(file) || /^bin\\npx\.cmd$/i.test(file);
    };
    expect(() => resolveCommand("npx", ";.;bin;;C:\\tools", { ...win, exists })).toThrow("Command not found on PATH");
    expect(asked.length).toBeGreaterThan(0);
    for (const file of asked) expect(file.toLowerCase().startsWith("c:\\tools\\"), file).toBe(true);
  });

  it("throws when PATH is missing", () => {
    expect(() => resolveCommand("npx", undefined, { ...win, exists: () => true })).toThrow("Command not found on PATH");
  });
});

describe("resolveCommand on posix", () => {
  const posix = { platform: "linux" as const };

  it("finds a bare name on PATH", () => {
    expect(resolveCommand("uvx", "/usr/bin:/opt/bin", { ...posix, exists: only(["/opt/bin/uvx"]) })).toBe("/opt/bin/uvx");
  });

  it("never searches an empty or relative PATH entry", () => {
    const exists = (file: string) => !file.startsWith("/");
    expect(() => resolveCommand("uvx", ":.:bin::", { ...posix, exists })).toThrow("Command not found on PATH: uvx");
  });
});

describe("resolveCommand with a path", () => {
  it("returns a command that contains a separator unchanged", () => {
    const never = () => {
      throw new Error("must not look at the file system");
    };
    expect(resolveCommand("./server.sh", "/usr/bin", { platform: "linux", exists: never })).toBe("./server.sh");
    expect(resolveCommand("C:\\x\\y.exe", "C:\\tools", { platform: "win32", exists: never })).toBe("C:\\x\\y.exe");
    expect(resolveCommand("bin/server", "C:\\tools", { platform: "win32", exists: never })).toBe("bin/server");
  });
});

describe("launchCwd", () => {
  const base: ServerSpec = {
    id: "custom:s",
    client: "custom",
    name: "s",
    source: "/configs/team/mcp.json",
    scope: "explicit",
    transport: "stdio",
    command: "node",
  };

  it("uses the config file's folder for an explicit config without cwd", () => {
    expect(launchCwd(base)).toBe(dirname(base.source));
  });

  it("uses the home directory for a user config without cwd", () => {
    expect(launchCwd({ ...base, scope: "user" })).toBe(homedir());
  });

  it("uses the home directory for a project spec that somehow has no cwd", () => {
    expect(launchCwd({ ...base, scope: "project" })).toBe(homedir());
  });

  it("uses the spec's cwd whenever it is set", () => {
    for (const scope of ["user", "project", "explicit"] as const) {
      expect(launchCwd({ ...base, scope, cwd: "/srv/work" })).toBe("/srv/work");
    }
  });
});

describe("launchPath", () => {
  const base: ServerSpec = { id: "custom:s", client: "custom", name: "s", source: "x", scope: "explicit", transport: "stdio", command: "node" };

  it("prefers PATH from the server's env, whatever its letter case", () => {
    expect(launchPath({ ...base, env: { Path: "/from/config" } })).toBe("/from/config");
  });

  it("falls back to this process's PATH", () => {
    const own = Object.entries(process.env).find(([k]) => k.toUpperCase() === "PATH")?.[1];
    expect(launchPath(base)).toBe(own);
    expect(launchPath({ ...base, env: { OTHER: "1" } })).toBe(own);
  });
});
