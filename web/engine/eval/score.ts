import type { LogLine } from "@/lib/run";
import { diagnose } from "../diagnose";
import { type Files, type Problem, type Project, proposeFix } from "../fix";
import { type GuideStep, readGuide } from "../guide";

/** A failure from a real test run, with the answer we checked ourselves */
export interface Case {
  id: string;
  repo: string;
  commit: string;
  python: string;
  command: string;
  /** Problems that were fixed before this one showed up */
  after: string[];
  expect: {
    /** Patterns that a right explanation contains */
    cause: string[];
    /** File (or files, split by |) and what one of them must contain afterwards. Null: the project's own code must change, so no edit is right. */
    change: Record<string, string> | null;
  };
  log: LogLine[];
}

export interface Answer {
  title: string;
  cause: string;
  fix: string;
  files: Files | null;
}

export interface Score {
  cause: boolean;
  change: boolean;
}

const read = (c: Case, project: Project) => readGuide(project.files[project.guidePath], c.repo, c.commit) ?? [];

/** What the engine knew when this step failed. */
export function situation(c: Case, original: Project, all: Case[]): { project: Project; problem: Problem; steps: GuideStep[] } {
  let project = original;
  for (const id of c.after) {
    const earlier = all.find((x) => x.id === id)!;
    const before = at(earlier, project);
    const fix = proposeFix(project, before.problem, before.steps);
    if (!fix) throw new Error(`${c.id}: the rules no longer solve ${id}`);
    project = { ...project, files: { ...project.files, ...fix.files } };
  }
  return { project, ...at(c, project) };
}

function at(c: Case, project: Project): { problem: Problem; steps: GuideStep[] } {
  const steps = read(c, project);
  const plain = (text: string) => text.replace(/^python3? - /, "python3 - ").trim();
  const step = steps.find((s) => s.commands.some((x) => plain(x) === plain(c.command)));
  if (!step) throw new Error(`${c.id}: the guide no longer has the command ${c.command}`);
  const command = step.commands.find((x) => plain(x) === plain(c.command))!;
  return { steps, problem: { diagnosis: diagnose(c.log, c.python), step, command, log: c.log } };
}

export function score(c: Case, project: Project, answer: Answer | null): Score {
  if (!answer) return { cause: false, change: false };
  const words = `${answer.title}\n${answer.cause}\n${answer.fix}`;
  const { cause, change } = c.expect;
  return {
    cause: cause.every((p) => new RegExp(p, "i").test(words)),
    change: change === null
      ? answer.files === null
      : Object.entries(change).every(([paths, pattern]) =>
          paths.split("|").some((path) => answer.files?.[path] !== undefined && answer.files[path] !== project.files[path] && new RegExp(pattern, "m").test(answer.files[path])),
        ),
  };
}

/** The fixed rules on the same cases, to compare with. */
export function rulesAnswer({ project, problem, steps }: ReturnType<typeof situation>): Answer | null {
  if (problem.diagnosis.rule === "other" && problem.diagnosis.title === "This step stopped with an error") return null;
  const fix = proposeFix(project, problem, steps);
  return { ...problem.diagnosis, fix: fix?.description ?? problem.diagnosis.fix, files: fix?.files ?? null };
}
