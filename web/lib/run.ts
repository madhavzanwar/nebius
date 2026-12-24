/**
 * The contract between the test engine and the UI. The engine emits RunEvents in order;
 * the UI folds them into a RunState. The recorded run uses exactly the same path.
 */
export type StepStatus = "waiting" | "running" | "passed" | "failed" | "untested" | "skipped";
export type LogLevel = "command" | "output" | "error" | "success";
export type Phase = "waiting" | "testing" | "fixing" | "finished";

export interface Machine {
  id: string;
  python: string;
  os: string;
  /** null for a CPU-only machine */
  gpu: string | null;
}

export interface Step {
  id: string;
  name: string;
}

/** guide: the guide or project is wrong. untested: our machine could not run it. */
export type FindingKind = "guide" | "untested" | "unknown";

export interface Finding {
  kind: FindingKind;
  title: string;
  cause: string;
  /** What was changed, or for an open problem what someone could try */
  fix: string;
  /** fixed: gone on fresh machines. partly: gone on some of them, but not on `stillOn`. */
  outcome: "fixed" | "partly" | "open";
  stillOn: string[];
  machines: string[];
  /** It only showed up in a later test, once the problem in front of it was out of the way. */
  behind?: boolean;
  /** Explained by the Nemotron model, because no fixed rule knew the error */
  byNemotron?: boolean;
  evidence: { attempt: number; machine: string; step: string; text: string };
}

/** The recorded run that the homepage shows. Runs of the engine have eight hexadecimal digits instead. */
export const EXAMPLE_ID = "example";

export interface RunPlan {
  id: string;
  repo: string;
  commit: string;
  machines: Machine[];
  steps: Step[];
}

export interface FileChange {
  path: string;
  before: string;
  after: string;
}

/** One picture of the guide next to what really came out of the run */
export interface PictureCheck {
  path: string;
  shows: string;
  result: "matches" | "differs";
  reason: string;
}

export interface RunReport {
  guidePath: string;
  /** What to change, the guide first. Empty when no tested change made more machines work. */
  changes: FileChange[];
  findings: Finding[];
  pictures?: PictureCheck[];
}

/** `t` is seconds since the run began. `attempt` is 0 for the original guide, then one more per fix. */
export type RunEvent = { t: number } & (
  /** `steps` is set when a fix changed the steps of the guide */
  | { type: "attempt.started"; attempt: number; steps?: Step[] }
  | { type: "step.started"; attempt: number; machine: string; step: string }
  | { type: "log"; attempt: number; machine: string; step: string; level: LogLevel; text: string }
  | { type: "step.finished"; attempt: number; machine: string; step: string; status: "passed" | "failed" | "untested" }
  | { type: "fix.started" }
  /** `best` is the attempt whose guide the report recommends */
  | { type: "run.finished"; best?: number }
);

export interface LogLine {
  level: LogLevel;
  text: string;
}

export interface Cell {
  status: StepStatus;
  startedAt?: number;
  endedAt?: number;
  log: LogLine[];
}

/** cells[machineId][stepId] */
export type Attempt = Record<string, Record<string, Cell>>;

export interface RunState {
  phase: Phase;
  /** Seconds on the run's own clock */
  clock: number;
  attempts: Attempt[];
  /** The steps of each attempt */
  steps: Step[][];
  best: number | null;
}

export const initialState: RunState = { phase: "waiting", clock: 0, attempts: [], steps: [], best: null };

/** The plan as it was for one attempt. */
export const planOf = (plan: RunPlan, state: RunState, attempt: number): RunPlan => ({ ...plan, steps: state.steps[attempt] ?? plan.steps });

const emptyAttempt = (plan: RunPlan): Attempt =>
  Object.fromEntries(
    plan.machines.map((m) => [
      m.id,
      Object.fromEntries(plan.steps.map((s) => [s.id, { status: "waiting", log: [] } satisfies Cell])),
    ]),
  );

function patchCell(
  state: RunState,
  at: { attempt: number; machine: string; step: string },
  change: (cell: Cell) => Cell,
): RunState {
  const attempt = state.attempts[at.attempt];
  const cell = attempt?.[at.machine]?.[at.step];
  if (!attempt || !cell) return state;
  const next = { ...attempt, [at.machine]: { ...attempt[at.machine], [at.step]: change(cell) } };
  return { ...state, attempts: state.attempts.map((a, i) => (i === at.attempt ? next : a)) };
}

export function applyEvent(plan: RunPlan, previous: RunState, event: RunEvent): RunState {
  const state = { ...previous, clock: Math.max(previous.clock, event.t) };
  switch (event.type) {
    case "attempt.started": {
      const attempts = [...state.attempts];
      const steps = [...state.steps];
      steps[event.attempt] = event.steps ?? plan.steps;
      attempts[event.attempt] = emptyAttempt({ ...plan, steps: steps[event.attempt] });
      return { ...state, phase: "testing", attempts, steps };
    }
    case "step.started":
      return patchCell(state, event, (c) => ({ ...c, status: "running", startedAt: event.t }));
    case "log":
      return patchCell(state, event, (c) => ({ ...c, log: [...c.log, { level: event.level, text: event.text }] }));
    case "step.finished": {
      let next = patchCell(state, event, (c) => ({ ...c, status: event.status, endedAt: event.t }));
      if (event.status !== "passed") {
        // Later steps depend on this one, so that machine stops here.
        const { steps } = planOf(plan, state, event.attempt);
        for (const step of steps.slice(steps.findIndex((s) => s.id === event.step) + 1)) {
          next = patchCell(next, { ...event, step: step.id }, (c) => ({ ...c, status: "skipped" }));
        }
      }
      return next;
    }
    case "fix.started":
      return { ...state, phase: "fixing" };
    case "run.finished":
      return { ...state, phase: "finished", best: event.best ?? state.attempts.length - 1 };
  }
}

export const replay = (plan: RunPlan, events: RunEvent[]): RunState =>
  events.reduce((state, event) => applyEvent(plan, state, event), initialState);

export function machineStatus(attempt: Attempt, machineId: string): StepStatus {
  const cells = Object.values(attempt[machineId] ?? {});
  if (cells.some((c) => c.status === "failed")) return "failed";
  if (cells.some((c) => c.status === "untested")) return "untested";
  if (cells.length > 0 && cells.every((c) => c.status === "passed")) return "passed";
  return cells.some((c) => c.status !== "waiting") ? "running" : "waiting";
}

export const countStatus = (plan: RunPlan, attempt: Attempt, status: StepStatus): number =>
  plan.machines.filter((m) => machineStatus(attempt, m.id) === status).length;

export const passCount = (plan: RunPlan, attempt: Attempt): number => countStatus(plan, attempt, "passed");

export interface CellRef {
  machine: string;
  step: string;
}

/** The attempt and the log that a link asks for. Null when it asks for nothing that this run has. */
export function openFrom(query: { get(name: string): string | null }, plan: RunPlan, state: RunState): { attempt: number; cell: CellRef | null } | null {
  const asked = query.get("attempt") ?? "";
  const attempt = Number(asked);
  if (!/^\d$/.test(asked) || attempt >= state.attempts.length) return null;
  const machine = plan.machines.find((m) => m.id === query.get("machine"));
  const step = planOf(plan, state, attempt).steps.find((s) => s.id === query.get("step"));
  return { attempt, cell: machine && step ? { machine: machine.id, step: step.id } : null };
}

/** What to show when the user has not picked a cell: the first failure, else the latest activity. */
export function defaultCell(plan: RunPlan, attempt: Attempt): CellRef {
  const refs = plan.machines.flatMap((m) => plan.steps.map((s) => ({ machine: m.id, step: s.id })));
  const cellOf = (r: CellRef) => attempt[r.machine][r.step];
  const byFailureTime = refs
    .filter((r) => cellOf(r).status === "failed" || cellOf(r).status === "untested")
    .sort((a, b) => cellOf(a).endedAt! - cellOf(b).endedAt!);
  if (byFailureTime[0]) return byFailureTime[0];
  const first = refs.filter((r) => r.machine === plan.machines[0].id);
  return first.findLast((r) => cellOf(r).status !== "waiting") ?? first[0];
}

export const statusText: Record<StepStatus, string> = {
  waiting: "Waiting",
  running: "Running",
  passed: "Passed",
  failed: "Failed",
  untested: "Not tested",
  skipped: "Skipped",
};

export const machineName = (m: Machine): string => `Python ${m.python}, ${m.gpu ? "GPU" : "CPU"}`;

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}
