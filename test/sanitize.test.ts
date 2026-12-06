import { describe, expect, it } from "vitest";
import { formatFieldChange, formatFinding, revealInvisible } from "../src/report.js";
import { controlChars } from "../src/rules/control-chars.js";
import { stripControl } from "../src/sanitize.js";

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
