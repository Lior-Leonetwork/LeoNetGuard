import { statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { ServerSpec } from "./types.js";

const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Find a bare command name on PATH ourselves, so the current directory is never searched
 * (Windows searches it first). A command that contains a path separator is returned unchanged.
 * Throws if a bare name is not found on PATH.
 */
export function resolveCommand(
  command: string,
  pathVar: string | undefined,
  opts: { platform?: NodeJS.Platform; pathExt?: string; exists?: (file: string) => boolean } = {},
): string {
  if (command.includes("/") || command.includes("\\")) return command;

  const win = (opts.platform ?? process.platform) === "win32";
  const p = win ? path.win32 : path.posix;
  const exists = opts.exists ?? isFile;

  const names: string[] = [];
  if (win) {
    if (p.extname(command)) names.push(command);
    const pathExt = opts.pathExt ?? process.env.PATHEXT;
    for (const ext of (pathExt || DEFAULT_PATHEXT).split(";")) if (ext) names.push(command + ext);
  } else {
    names.push(command);
  }

  // An empty or relative PATH entry means "the current directory": never search it.
  const dirs = command ? (pathVar ?? "").split(p.delimiter).filter((dir) => dir && p.isAbsolute(dir)) : [];
  for (const dir of dirs) {
    for (const name of names) {
      const file = p.join(dir, name);
      if (exists(file)) return file;
    }
  }
  throw new Error(`Command not found on PATH: ${command}`);
}

/** The PATH the child process will see: from the server's own env if it sets one, else ours. */
export function launchPath(spec: ServerSpec): string | undefined {
  const find = (env: Record<string, string | undefined> | undefined) =>
    Object.entries(env ?? {}).find(([name]) => name.toUpperCase() === "PATH")?.[1];
  return find(spec.env) ?? find(process.env);
}

/**
 * Where the server process starts. Never the directory LeoNetGuard happens to run in:
 * that may be a freshly cloned repo, and a relative command or script would resolve inside it.
 */
export function launchCwd(spec: ServerSpec): string {
  if (spec.cwd) return spec.cwd;
  if (spec.scope === "explicit") return path.dirname(spec.source);
  // Project specs always get a cwd in discovery; the home directory is a neutral fallback.
  return homedir();
}
