import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadBaseline } from "../src/baseline.js";
import { cleanupTmp, tmpDir } from "./tmp.js";

afterEach(cleanupTmp);

function file(content: unknown): string {
  const path = join(tmpDir("lng-base-"), "baseline.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

describe("loadBaseline", () => {
  it("returns an empty baseline when there is no file", () => {
    expect(loadBaseline(join(tmpdir(), "lng-no-such-dir", "baseline.json"))).toEqual({ version: 1, servers: {} });
  });

  it("loads a valid file", () => {
    const b = { version: 1, servers: { "custom:a": { specHash: "0", approvedAt: "2026-01-01T00:00:00.000Z", tools: {}, prompts: {} } } };
    expect(loadBaseline(file(b))).toEqual(b);
  });

  it("rejects a file whose servers is not a map", () => {
    for (const servers of [null, [], ["a"], "x", 3, undefined]) {
      expect(() => loadBaseline(file({ version: 1, servers })), JSON.stringify(servers)).toThrow("Unsupported baseline format");
    }
  });

  it("rejects other shapes and versions", () => {
    for (const content of [null, [], 7, { version: 2, servers: {} }, { servers: {} }, { version: 1, servers: {}, trusted: [] }, { version: 1, servers: {}, trusted: "x" }]) {
      expect(() => loadBaseline(file(content)), JSON.stringify(content)).toThrow("Unsupported baseline format");
    }
    expect(() => loadBaseline(file("not json"))).toThrow("Could not parse baseline");
  });
});
