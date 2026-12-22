import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffLines, toPatch } from "./diff";
import { parseRepo } from "./repo";
import { defaultCell, formatDuration, passCount, replay } from "./run";
import { sampleEvents, samplePlan, sampleReport } from "./sample";

describe("sample run", () => {
  const end = replay(samplePlan, sampleEvents);

  it("goes from one passing machine to all four", () => {
    expect(end.phase).toBe("finished");
    expect(end.attempts.map((a) => passCount(samplePlan, a))).toEqual([1, 4]);
  });

  it("skips later steps on a machine that failed", () => {
    expect(end.attempts[0]["py312-cpu"].torch.status).toBe("failed");
    expect(end.attempts[0]["py312-cpu"].demo.status).toBe("skipped");
  });

  it("backs every finding with a line that is really in the log", () => {
    for (const { evidence } of sampleReport.findings) {
      const log = end.attempts[0][evidence.machine][evidence.step].log;
      expect(log.map((l) => l.text)).toContain(evidence.text);
    }
  });

  it("opens the earliest failure by default", () => {
    expect(defaultCell(samplePlan, end.attempts[0])).toEqual({ machine: "py312-cpu", step: "torch" });
  });
});

describe("diff", () => {
  it("marks only the part of a line that changed", () => {
    const [removed, added] = diffLines("Requires Python 3.10.", "Requires Python 3.10 or newer.");
    expect(removed.text.slice(...removed.changed!)).toBe("");
    expect(added.text.slice(...added.changed!)).toBe(" or newer");
  });

  const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
  const { path: guidePath, ...sample } = sampleReport.changes[0];
  it.each([
    ["the sample", sample.before, sample.after],
    ["two distant changes", `${long}\n`, `first\n${long.replace("line 30\n", "")}\n`],
    ["no newline at the end", long, `${long.replace("line 5", "five")}\nnumpy`],
    ["a newline added at the end", long, `${long}\n`],
  ])("makes a patch that git applies: %s", (_, before, after) => {
    const dir = mkdtempSync(path.join(tmpdir(), "patch-"));
    try {
      writeFileSync(path.join(dir, guidePath), before);
      execFileSync("git", ["apply", "-"], { cwd: dir, input: toPatch(guidePath, before, after) });
      expect(readFileSync(path.join(dir, guidePath), "utf8")).toBe(after);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

it.each([
  ["https://github.com/huggingface/diffusers", "huggingface/diffusers"],
  ["github.com/openai/whisper.git", "openai/whisper"],
  [" https://github.com/a/b/tree/main?x=1 ", "a/b"],
  ["https://gitlab.com/a/b", null],
  ["https://github.com/only-owner", null],
  ["https://evil.com/github.com/a/b", null],
  ["https://github.com/a/..", null],
  ["", null],
])("parses %j", (input, expected) => expect(parseRepo(input)).toBe(expected));

it("formats durations", () => {
  expect(formatDuration(9.4)).toBe("9s");
  expect(formatDuration(65)).toBe("1m 05s");
});

describe("colour contrast", () => {
  const css = readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");
  const token = (name: string) => css.match(new RegExp(`--color-${name}: (#[0-9a-f]{6})`))![1];
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(token(a)), luminance(token(b))].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  it.each(["ink", "muted", "faint", "pass", "fail", "run", "info"])("%s is readable on every surface", (text) => {
    for (const surface of ["canvas", "surface", "raised", "inset"]) {
      expect(contrast(text, surface), surface).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("control borders are visible", () => {
    for (const surface of ["canvas", "surface", "raised"]) {
      expect(contrast("line-strong", surface), surface).toBeGreaterThanOrEqual(3);
    }
  });

  it("matches the values in design.md", () => {
    const rules = readFileSync(path.resolve(__dirname, "../../design.md"), "utf8");
    const documented = [...rules.matchAll(/\| `([a-z-]+)` \| `(#[0-9a-f]{6})` \|/g)];
    expect(documented).toHaveLength(13);
    for (const [, name, value] of documented) expect(token(name), name).toBe(value);
  });
});
