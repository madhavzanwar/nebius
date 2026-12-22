import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { type LogLevel, type LogLine, machineStatus, replay, type RunEvent, type StepStatus } from "@/lib/run";
import { type Diagnosis, diagnose, isErrorLine } from "./diagnose";
import { Findings } from "./findings";
import { DEPENDENCY_FILE, type Problem, type Project, proposeFix } from "./fix";
import { type GuideStep, readGuide } from "./guide";
import { checkMachines, Container, Downloads, EngineError, MACHINES, type TestMachine } from "./machine";
import { askNemotron } from "./nemotron";
import { type Run, runs, save } from "./store";

const exec = promisify(execFile);
const MAX_RUNS = 2;
const MAX_LINES = 1500;
const MAX_FIXES = 4;
const SETUP_LIMIT = Number(process.env.SETUP_STEP_SECONDS) || 30 * 60;
/** Training examples can run for days. Working for this long without an error counts as working. */
const RUN_LIMIT = Number(process.env.RUN_STEP_SECONDS) || 180;

/** Reads the guide out of git, never from checked-out files, so a link in the repo cannot escape. */
async function fetchProject(repo: string): Promise<Project & { commit: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), "guide-"));
  const git = async (...args: string[]) =>
    (await exec("git", args, { cwd: dir, timeout: 120_000, maxBuffer: 1 << 24, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })).stdout;
  try {
    await git("clone", "--quiet", "--bare", "--depth", "1", `https://github.com/${repo}`, "repo.git").catch(() => {
      throw new EngineError(`Could not open github.com/${repo}. Check that the project exists and is public.`);
    });
    const show = (file: string) => git("-C", "repo.git", "show", `HEAD:${file}`);
    const tree = (await git("-C", "repo.git", "ls-tree", "-r", "--name-only", "HEAD")).split("\n").filter(Boolean);
    const guidePath = tree.find((f) => /^readme(\.(md|markdown|rst|txt))?$/i.test(f));
    if (!guidePath) throw new EngineError("This project has no README, so there is no guide to test.");
    const paths = [guidePath, ...tree.filter((f) => DEPENDENCY_FILE.test(f))];
    return {
      commit: (await git("-C", "repo.git", "rev-parse", "HEAD")).trim(),
      guidePath,
      files: Object.fromEntries(await Promise.all(paths.map(async (p) => [p, await show(p)]))),
      tree,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function startRun(repo: string): Promise<string> {
  if ([...runs.values()].filter((r) => !r.done).length >= MAX_RUNS)
    throw new EngineError(`${MAX_RUNS} projects are being tested right now. Try again when one finishes.`);
  await checkMachines();
  const project = await fetchProject(repo);
  const { guidePath, commit } = project;
  const steps = readGuide(project.files[guidePath], repo, commit);
  if (!steps) throw new EngineError(`${guidePath} has no commands to follow. Try a project with a setup section.`);

  const run: Run = {
    plan: {
      id: randomUUID().slice(0, 8),
      repo,
      commit: commit.slice(0, 7),
      sample: false,
      machines: MACHINES.map(({ image: _, ...machine }) => machine),
      steps: names(steps),
    },
    report: { guidePath, changes: [], findings: [] },
    events: [],
    done: false,
    startedAt: Date.now(),
    listeners: new Set(),
  };
  runs.set(run.plan.id, run);
  void testAndFix(run, project, commit, steps);
  return run.plan.id;
}

const names = (steps: GuideStep[]) => steps.map(({ id, name }) => ({ id, name }));

type Unstamped = RunEvent extends infer E ? (E extends RunEvent ? Omit<E, "t"> : never) : never;

function emit(run: Run, event: Unstamped): void {
  const stamped = { t: Math.round((Date.now() - run.startedAt) / 100) / 10, ...event } as RunEvent;
  run.events.push(stamped);
  for (const listener of run.listeners) listener(stamped);
}

/** Tests the guide, fixes what it can, and starts over on new machines until nothing more can be fixed. */
async function testAndFix(run: Run, original: Project, commit: string, firstSteps: GuideStep[]): Promise<void> {
  const findings = new Findings();
  const versions = [original];
  const downloads = new Downloads();
  let steps = firstSteps;
  try {
    for (let attempt = 0; ; attempt++) {
      const project = versions[attempt];
      emit(run, { type: "attempt.started", attempt, ...(attempt > 0 && { steps: names(steps) }) });
      const problems = (await Promise.all(MACHINES.map((m) => testMachine(run, downloads, attempt, project, original, steps, m)))).filter((p) => p !== null);
      for (const p of problems) findings.add(attempt, p);
      if (attempt === MAX_FIXES) break;

      // Fix every problem of this round at once, then test all of them together.
      let next = project;
      for (const p of findings.unique(problems)) {
        if (p.diagnosis.kind === "untested") continue;
        let fix = proposeFix(next, p, steps);
        if (!fix) {
          const python = MACHINES.find((m) => m.id === p.machine)!.python;
          const advice = await askNemotron(next, p, steps, python, (guide) => readGuide(guide, run.plan.repo, commit));
          if (!advice) continue;
          findings.explain(p, advice);
          fix = advice.files && { description: advice.fix, files: advice.files };
        }
        if (!fix) continue;
        next = { ...next, files: { ...next.files, ...fix.files } };
        findings.applied(attempt, p, fix.description);
      }
      const nextSteps = next === project ? null : readGuide(next.files[next.guidePath], run.plan.repo, commit);
      if (!nextSteps) break;
      emit(run, { type: "fix.started" });
      versions.push(next);
      steps = nextSteps;
    }
  } catch (error) {
    console.error("The run stopped early", error);
  } finally {
    await downloads.remove();
  }

  const best = bestAttempt(run);
  run.report = {
    guidePath: original.guidePath,
    changes: Object.entries(versions[best].files)
      .filter(([path, after]) => after !== original.files[path])
      .map(([path, after]) => ({ path, before: original.files[path], after })),
    findings: findings.report(best),
  };
  run.done = true;
  emit(run, { type: "run.finished", best });
  await save(run).catch((error) => console.error("Could not save the run", error));
}

/** The first attempt with the most working machines. One that breaks a machine that worked before never counts. */
function bestAttempt(run: Run): number {
  const { attempts } = replay(run.plan, run.events);
  const works = attempts.map((a) => run.plan.machines.filter((m) => machineStatus(a, m.id) === "passed").map((m) => m.id));
  return works.reduce((best, ids, i) => (ids.length > works[best].length && works[0].every((id) => ids.includes(id)) ? i : best), 0);
}

/** A file that is missing because we stopped the command that would have made it is not the guide's fault. */
export function afterCut(found: Diagnosis, cutShort: { name: string } | null): Diagnosis {
  if (!cutShort || found.rule !== "missing-file") return found;
  return {
    kind: "untested",
    rule: "other",
    title: `${found.title.replace(/ does not exist$/, "")} was not ready yet`,
    cause: `We stopped "${cutShort.name}" early to save time, and this step may need the file it makes at the end.`,
    fix: "Test it with a longer time limit.",
    text: found.text,
  };
}

type MachineProblem = Problem & { machine: string };

/** Follows the steps on one fresh machine. Returns the problem that stopped it, or null if all steps worked. */
async function testMachine(
  run: Run,
  downloads: Downloads,
  attempt: number,
  project: Project,
  original: Project,
  steps: GuideStep[],
  machine: TestMachine,
): Promise<MachineProblem | null> {
  let container: Container | null = null;
  /** The last demo or training command we stopped before it was done */
  let cutShort: GuideStep | null = null;
  try {
    for (const step of steps) {
      const at = { attempt, machine: machine.id, step: step.id };
      const log: LogLine[] = [];
      const write = (level: LogLevel, text: string) => {
        log.push({ level, text });
        // Keep a very long log readable; the diagnosis still sees every line.
        if (log.length <= MAX_LINES) emit(run, { type: "log", ...at, level, text });
        else if (log.length === MAX_LINES + 1) emit(run, { type: "log", ...at, level: "output", text: "Log shortened here." });
      };
      const finish = (status: Extract<StepStatus, "passed" | "failed" | "untested">) => emit(run, { type: "step.finished", ...at, status });

      emit(run, { type: "step.started", ...at });
      if (step.note) write("output", step.note);
      try {
        container ??= await Container.start(machine, downloads);
        for (const command of step.commands) {
          write("command", command);
          const limit = step.kind === "run" ? RUN_LIMIT : SETUP_LIMIT;
          // Many guides leave out sudo for apt. A reader adds it, so a missing sudo is not a fault.
          const typed = command.replace(/^(?=apt(-get)?\s)/, "sudo ");
          const outcome = await container.exec(typed, limit, (text) => write(isErrorLine(text) ? "error" : "output", text));
          if (outcome === "passed") continue;
          if (outcome === "timeout" && step.kind === "run") {
            write("success", `Still running without an error after ${limit / 60} minutes, so it was stopped here.`);
            cutShort = step;
            continue;
          }
          const found: Diagnosis =
            outcome === "timeout"
              ? { kind: "untested", rule: "other", title: "This step took too long", cause: `It was stopped after ${limit / 60} minutes.`, fix: "Test it on a faster machine.", text: command }
              : afterCut(diagnose(log, machine.python), cutShort);
          if (log.length > MAX_LINES) emit(run, { type: "log", ...at, level: "error", text: found.text });
          finish(found.kind === "untested" ? "untested" : "failed");
          return { diagnosis: found, step, command, log, machine: machine.id };
        }
        if (step === steps[0]) {
          const changed = Object.keys(project.files).filter((path) => project.files[path] !== original.files[path]);
          for (const path of changed) {
            const written = await container.exec(`cat > '${path}'`, 30, () => {}, project.files[path]);
            if (written !== "passed") throw new Error(`Could not write ${path}`);
          }
          if (changed.length > 0) write("output", `Put in the fixed version of ${changed.join(" and ")}.`);
        }
        finish("passed");
      } catch (error) {
        console.error(error);
        write("error", "The test machine stopped working.");
        const diagnosis: Diagnosis = {
          kind: "untested",
          rule: "other",
          title: "The test machine stopped working",
          cause: "This is a problem on our side and says nothing about the guide.",
          fix: "Run the test again.",
          text: "The test machine stopped working.",
        };
        finish("untested");
        return { diagnosis, step, command: "", log, machine: machine.id };
      }
    }
    return null;
  } finally {
    await container?.remove();
  }
}
