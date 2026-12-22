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
}

/** Keeps track of each problem over all attempts, so the report can say which ones are really gone. */
export class Findings {
  private entries: Entry[] = [];

  private find({ diagnosis, step }: Problem): Entry | undefined {
    return this.entries.find((e) => e.diagnosis.title === diagnosis.title && e.stepName === step.name);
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

  applied(attempt: number, problem: Problem, change: string): void {
    const entry = this.find(problem);
    if (entry) Object.assign(entry, { fixedAfter: attempt, change });
  }

  /** What to report when `best` is the recommended attempt. Trouble caused by a discarded fix is left out. */
  report(best: number): Finding[] {
    return this.entries
      .filter((e) => e.evidence.attempt <= best)
      .map(({ diagnosis: { kind, title, cause, fix }, evidence, seenOn, fixedAfter, change }) => {
        const machines = [...new Set([...seenOn].filter(([attempt]) => attempt <= best).flatMap(([, ids]) => [...ids]))];
        const stillOn = [...(seenOn.get(best) ?? [])];
        const tested = fixedAfter !== undefined && fixedAfter < best;
        const outcome = !tested || stillOn.length === machines.length ? "open" : stillOn.length > 0 ? "partly" : "fixed";
        return { kind, title, cause, fix: outcome === "open" ? fix : change!, outcome, stillOn, machines, evidence };
      });
  }
}
