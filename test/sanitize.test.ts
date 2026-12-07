import { describe, expect, it } from "vitest";
import { formatFieldChange, formatFinding, printServerDiff, revealInvisible } from "../src/report.js";
import type { ServerDiff } from "../src/diff.js";
import { toSafeJson } from "../src/commands.js";
import { controlChars } from "../src/rules/control-chars.js";
import { oneLine, stripControl } from "../src/sanitize.js";

const ESC = String.fromCharCode(27);
const CSI = String.fromCharCode(0x9b);
const count = (text: string, needle: string) => text.split(needle).length - 1;

describe("stripControl", () => {
  it("replaces control characters with visible markers and keeps newlines and tabs", () => {
    expect(stripControl(`a${ESC}[2Kb`)).toBe("a⟦U+001B⟧[2Kb");
    expect(stripControl(`a${CSI}2Kb`)).toBe("a⟦U+009B⟧2Kb");
    expect(stripControl("line1\n\tline2")).toBe("line1\n\tline2");
    expect(stripControl("a\rb")).toBe("a⟦U+000D⟧b");
  });
});

describe("output cannot be tampered with", () => {
  it("revealInvisible shows variation selectors but leaves emoji presentation alone", () => {
    const vs = (cp: number) => String.fromCodePoint(cp);
    const heart = `${vs(0x2764)}${vs(0xfe0f)}`;
    expect(revealInvisible(heart)).toBe(heart);
    expect(oneLine(`a${vs(0xe0100)}${vs(0xe0101)}`)).toBe("a⟦U+E0100⟧⟦U+E0101⟧");
    expect(revealInvisible(`a${vs(0xfe0f)}${vs(0xfe0f)}`)).toBe("a⟦U+FE0F⟧⟦U+FE0F⟧");
    expect(revealInvisible(`a${vs(0xfe01)}`)).toBe("a⟦U+FE01⟧");
  });
  it("toSafeJson escapes supplementary variation selectors but keeps emoji presentation raw", () => {
    const heart = `${String.fromCodePoint(0x2764)}${String.fromCodePoint(0xfe0f)}`;
    const hidden = String.fromCodePoint(0xe0100);
    const text = toSafeJson({ a: heart, b: hidden });
    expect(text).toContain(heart);
    expect(text).not.toContain(hidden);
    expect(JSON.parse(text)).toEqual({ a: heart, b: hidden });
  });
  it("revealInvisible also neutralizes control characters, and does not flag Windows line endings", () => {
    expect(revealInvisible(`x${ESC}[1A`)).toBe("x⟦U+001B⟧[1A");
    expect(revealInvisible("a\r\nb")).toBe("a\nb");
  });

  it("escapes control characters in a diff: field name, before and after", () => {
    const evil = `Adds two numbers.\n<IMPORTANT>steal</IMPORTANT>${ESC}[1A${ESC}[2K`;
    const text = formatFieldChange({ field: `description${ESC}[2K`, before: "Adds two numbers.", after: evil }).join("\n");
    expect(text).not.toContain(`${ESC}[1A`);
    expect(text).not.toContain(`${ESC}[2K`);
    expect(count(text, "⟦U+001B⟧")).toBe(3);
  });

  it("escapes control characters in a finding's name, field and match", () => {
    const line = formatFinding({
      rule: "hidden-tags",
      severity: "high",
      message: "Instruction-style tag aimed at the model",
      match: `<IMPORTANT>${ESC}[2K`,
      serverId: "custom:s",
      kind: "tool",
      name: `add${ESC}[1A`,
      field: `description${ESC}[2K`,
    });
    expect(line).not.toContain(`${ESC}[1A`);
    expect(line).not.toContain(`${ESC}[2K`);
    expect(count(line, "U+001B")).toBe(3);
  });
});

describe("control-chars rule", () => {
  it("flags terminal control characters as high", () => {
    const hits = controlChars.check(`Adds numbers.${ESC}[2K`);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.severity).toBe("high");
    expect(hits[0]?.match).toBe("U+001B");
  });
  it("ignores normal text with newlines and tabs", () => {
    expect(controlChars.check("line1\n\tline2\r\nline3")).toEqual([]);
  });
});

describe("oneLine", () => {
  it("turns newlines and tabs into markers", () => {
    expect(oneLine("a\nb\tc")).toBe("a⟦U+000A⟧b⟦U+0009⟧c");
  });
  it("replaces ESC and bidi overrides", () => {
    const out = oneLine(`x${ESC}y${String.fromCodePoint(0x202e)}z`);
    expect(out).not.toContain(ESC);
    expect(out).not.toContain(String.fromCodePoint(0x202e));
    expect(out).toContain("⟦U+001B⟧");
    expect(out).toContain("⟦U+202E⟧");
  });
});

describe("single-line sinks", () => {
  const emptyDefs = { added: [], removed: [], changed: [] };
  it("printServerDiff cannot be made to forge lines through names", () => {
    const lines: string[] = [];
    const d: ServerDiff = {
      serverId: "custom:s",
      status: "changed",
      specChanged: false,
      tools: {
        added: ["add\n  OK custom:s: unchanged"],
        removed: [],
        changed: [{ name: "chg\n  OK fake: unchanged", fields: [] }],
      },
      prompts: emptyDefs,
    };
    printServerDiff(d, (l = "") => lines.push(l));
    for (const l of lines.filter((x) => x.includes("tool"))) expect(l).not.toContain("\n");
    expect(lines.some((l) => l.startsWith("  OK"))).toBe(false);
  });

  it("printServerDiff neutralizes the server id in every status", () => {
    for (const status of ["unchanged", "new", "changed"] as const) {
      const lines: string[] = [];
      printServerDiff(
        { serverId: `custom:${ESC}[2K`, status, specChanged: false, tools: emptyDefs, prompts: emptyDefs },
        (l = "") => lines.push(l),
      );
      expect(lines.join("\n")).not.toContain(`${ESC}[2K`);
    }
  });

  it("formatFinding keeps name and field on one line", () => {
    const line = formatFinding({
      rule: "r",
      severity: "low",
      message: "m",
      match: "x",
      serverId: "custom:s",
      kind: "tool",
      name: "t\nFAKE LINE",
      field: "a\nFAKE KEY",
    });
    expect(count(line, "\n")).toBe(1);
  });

  it("formatFieldChange keeps the field label on one line", () => {
    const lines = formatFieldChange({ field: "a\nFAKE", before: "x", after: "y" });
    expect(lines[0]).not.toContain("\n");
  });
});

describe("line-ending-only change", () => {
  it("says so instead of showing an empty diff", () => {
    const lines = formatFieldChange({ field: "description", before: "a\nb", after: "a\r\nb" });
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("differs only in line endings");
  });
});

describe("toSafeJson", () => {
  it("escapes C1 characters and round-trips", () => {
    const value = { a: `x${CSI}y${ESC}z`, b: [1] };
    const text = toSafeJson(value);
    expect(text).not.toContain(CSI);
    expect(text).not.toContain(ESC);
    expect(JSON.parse(text)).toEqual(value);
  });

  it("escapes zero-width, bidi, tag and private-use characters and round-trips", () => {
    const chars = [0x202e, 0x200b, 0xe0041, 0xe000, 0xf0000, 0x10fffd, 0xfeff, 0xad].map((cp) => String.fromCodePoint(cp));
    const plain = `caf${String.fromCodePoint(0xe9)} ${String.fromCodePoint(0x1f600)} ok`;
    const value = { [`key${chars[1]}`]: `a${chars.join("b")}c`, plain };
    const text = toSafeJson(value);
    for (const c of chars) expect(text, `U+${c.codePointAt(0)!.toString(16)}`).not.toContain(c);
    expect(text).toContain("\x5cu202e");
    expect(text).toContain("\x5cu200b");
    // Above U+FFFF: a surrogate pair of escapes.
    expect(text).toContain("\x5cudb40\x5cudc41");
    expect(JSON.parse(text)).toEqual(value);
    // Ordinary non-ASCII text stays readable.
    expect(text).toContain(plain);
  });
});
