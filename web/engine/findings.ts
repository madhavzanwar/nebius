import type { Finding } from "@/lib/run";
import type { Diagnosis } from "./diagnose";
import type { Problem } from "./fix";

type Seen = Problem & { machine: string };

interface Entry {
  diagnosis: Diagnosis;
  /** The step's name, because its position changes when a fix adds steps */
  stepName: string;
  evidence: Finding["evidence"];
  /** For each attempt, the machines that had it */
  seenOn: Map<number, Set<string>>;
  /** The attempt that failed and led to the change */
  fixedAfter?: number;
  change?: string;
  /** A better explanation than the rules had */
  advice?: Explanation;
}

type Explanation = Pick<Finding, "title" | "cause" | "fix">;

const plain = (text: string) => text.replace(/\d+/g, "0");

/** Keeps track of each problem over all attempts, so the report can say which ones are really gone. */
export class Findings {
  private entries: Entry[] = [];

  private find({ diagnosis, step }: Problem): Entry | undefined {
    // All unknown errors share one title, so those are told apart by their text. Numbers in it differ per machine.
    const same = (d: Diagnosis) => d.title === diagnosis.title && (d.kind !== "unknown" || plain(d.text) === plain(diagnosis.text));
    return this.entries.find((e) => same(e.diagnosis) && e.stepName === step.name);
  }

  add(attempt: number, problem: Seen): void {
    let entry = this.find(problem);
    if (!entry) {
      const { diagnosis, step, machine } = problem;
      entry = {
        diagnosis,
        stepName: step.name,
        evidence: { attempt, machine, step: step.id, text: diagnosis.text },
        seenOn: new Map(),
      };
      this.entries.push(entry);
    }
    entry.seenOn.set(attempt, (entry.seenOn.get(attempt) ?? new Set()).add(problem.machine));
  }

  /** One problem per cause, so two machines with the same trouble get one fix. */
  unique<T extends Problem>(problems: T[]): T[] {
    return problems.filter((p, i) => problems.findIndex((q) => this.find(q) === this.find(p)) === i);
  }

  explain(problem: Problem, { title, cause, fix }: Explanation): void {
    const entry = this.find(problem);
    if (entry) entry.advice = { title, cause, fix };
  }

  applied(attempt: number, problem: Problem, change: string): void {
    const entry = this.find(problem);
    if (!entry) return;
    // An earlier change for the same problem is still in the guide, so the report names both.
    const before = entry.change && !entry.change.includes(change) ? `${entry.change} ` : "";
    Object.assign(entry, { fixedAfter: attempt, change: before + change });
  }

  /**
   * What to report when `best` is the recommended attempt. A later test that got past a problem shows
   * the next one behind it, which is worth knowing even though that test did not lead to a patch.
   */
  report(best: number): Finding[] {
    const on = (e: Entry, attempt: number, machine: string) => e.seenOn.get(attempt)?.has(machine) ?? false;
    // A machine that worked before the change was broken by it, so what stops it there is our own doing.
    const isBehind = (e: Entry) =>
      e.diagnosis.kind !== "untested" &&
      this.entries.some((front) => front !== e && on(front, e.evidence.attempt - 1, e.evidence.machine));
    return this.entries
      .filter((e) => e.evidence.attempt <= best || isBehind(e))
      .map(({ diagnosis, advice, evidence, seenOn, fixedAfter, change }) => {
        const { title, cause, fix } = advice ?? diagnosis;
        const kind = diagnosis.kind;
        const behind = evidence.attempt > best;
        const machines = [...new Set([...seenOn].filter(([attempt]) => behind || attempt <= best).flatMap(([, ids]) => [...ids]))];
        const stillOn = behind ? machines : [...(seenOn.get(best) ?? [])];
        const tested = !behind && fixedAfter !== undefined && fixedAfter < best;
        const outcome = !tested || stillOn.length === machines.length ? "open" : stillOn.length > 0 ? "partly" : "fixed";
        return { kind, title, cause, fix: outcome === "open" ? fix : change!, outcome, stillOn, machines, evidence, ...(behind && { behind }), ...(advice && { byNemotron: true }) };
      });
  }
}
