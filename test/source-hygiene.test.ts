import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BIDI_RANGES, TAG_RANGES, ZERO_WIDTH_RANGES, rangeRegex } from "../src/rules/charsets.js";

const root = resolve(import.meta.dirname, "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|json)$/.test(name) ? [p] : [];
  });
}

describe("source hygiene", () => {
  it("has no invisible characters or raw escape bytes in source files", () => {
    const bad = rangeRegex([...ZERO_WIDTH_RANGES, ...BIDI_RANGES, ...TAG_RANGES, [0x1b, 0x1b]]);
    const offenders: string[] = [];
    for (const dir of ["src", "demo", "test"]) {
      for (const file of files(join(root, dir))) {
        readFileSync(file, "utf8")
          .split("\n")
          .forEach((line, i) => {
            for (const m of line.matchAll(bad)) {
              offenders.push(`${file}:${i + 1} U+${m[0].codePointAt(0)!.toString(16).toUpperCase()}`);
            }
          });
      }
    }
    expect(offenders).toEqual([]);
  });
});
