import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffLines, toPatch } from "./diff";
import { example } from "./example";
import { pace, toPlayed, toRecorded } from "./pace";
import { parseRepo } from "./repo";
import { defaultCell, EXAMPLE_ID, formatDuration, openFrom, passCount, replay } from "./run";
import { changeBefore } from "./story";

describe("the recorded run on the homepage", () => {
  const { plan, report, events } = example;
  const end = replay(plan, events);

  it("goes from no working machine to all of them", () => {
    expect(end.phase).toBe("finished");
    expect(plan.id).toBe(EXAMPLE_ID);
    expect(passCount(plan, end.attempts[0])).toBe(0);
    expect(passCount(plan, end.attempts[end.best!])).toBe(plan.machines.length);
  });

  it("skips later steps on a machine that failed", () => {
    const steps = Object.values(end.attempts[0]["py312-cpu"]).map((c) => c.status);
    expect(steps).toEqual(["passed", "passed", "failed", "skipped"]);
  });

  it("backs every finding with a line that is really in the log", () => {
    expect(report.findings.length).toBeGreaterThan(0);
    for (const { evidence } of report.findings) {
      const { log } = end.attempts[evidence.attempt][evidence.machine][evidence.step];
      expect(log.some((l) => l.text.includes(evidence.text))).toBe(true);
    }
  });

  it("opens the earliest failure by default", () => {
    expect(defaultCell(plan, end.attempts[0])).toMatchObject({ step: "s3" });
  });

  it("shows no address of the computer it was recorded on", () => {
    expect(JSON.stringify(example).match(/172\.\d+\.|192\.168\.|127\.0\.0\.1|localhost|\/root\//)?.[0]).toBeUndefined();
  });
});

it("opens only what the run has", () => {
  const { plan, events } = example;
  const open = (query: string) => openFrom(new URLSearchParams(query), plan, replay(plan, events));
  expect(open("attempt=1&machine=py312-cpu&step=s4")).toEqual({ attempt: 1, cell: { machine: "py312-cpu", step: "s4" } });
  expect(open("attempt=1&machine=x&step=s4")).toEqual({ attempt: 1, cell: null });
  for (const query of ["", "attempt=9", "attempt=-1", "attempt=x", "machine=py312-cpu"]) expect(open(query), query).toBeNull();
});

describe("playback of the recorded run", () => {
  const { plan, report, events } = example;
  const marks = pace(events);

  it("is short, and holds every result long enough to read it", () => {
    expect(marks.at(-1)!.p).toBeLessThan(30);
    for (const { t } of events.filter((e) => e.type === "fix.started" || e.type === "run.finished"))
      expect(toPlayed(marks, t) - marks.findLast((m) => m.t < t)!.p).toBeGreaterThanOrEqual(1.5);
  });

  it("finds the same moment in both directions", () => {
    for (const t of [0, 4.4, 20, 100, 177.6, 375]) expect(toRecorded(marks, toPlayed(marks, t))).toBeCloseTo(t);
    expect(toRecorded(marks, 999)).toBe(375);
  });

  it("names the commands that each fix changed", () => {
    const state = replay(plan, events);
    expect(changeBefore(plan, state, report.findings, 0)).toBeNull();
    expect(changeBefore(plan, state, report.findings, 1)).toMatchObject({ removed: ["python setup.py install"], added: ["pip install ."] });
    expect(changeBefore(plan, state, report.findings, 2)).toMatchObject({ removed: [], added: ["cd pygcn"] });
  });
});

describe("diff", () => {
  it("marks only the part of a line that changed", () => {
    const [removed, added] = diffLines("Requires Python 3.10.", "Requires Python 3.10 or newer.");
    expect(removed.text.slice(...removed.changed!)).toBe("");
    expect(added.text.slice(...added.changed!)).toBe(" or newer");
  });

  it("never cuts a word in two", () => {
    const [removed, added] = diffLines("```python setup.py install```", "```pip install .```");
    expect(removed.text.slice(...removed.changed!)).toBe("python setup.py install");
    expect(added.text.slice(...added.changed!)).toBe("pip install .");
  });

  const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
  const { path: guidePath, ...change } = example.report.changes[0];
  it.each([
    ["the recorded run", change.before, change.after],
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
  ["git@github.com:openai/whisper.git", "openai/whisper"],
  ["ssh://git@github.com/openai/whisper", "openai/whisper"],
  ["openai/whisper", "openai/whisper"],
  ["https://gitlab.com/a/b", null],
  ["gitlab.com/a/b", null],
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
