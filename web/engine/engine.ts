import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { LogLevel, LogLine, RunEvent, StepStatus } from "@/lib/run";
import { addFinding, diagnose, isErrorLine } from "./diagnose";
import { type GuideStep, readGuide } from "./guide";
import { checkMachines, Container, EngineError, MACHINES, type TestMachine } from "./machine";
import { type Run, runs, save } from "./store";

const exec = promisify(execFile);
const MAX_RUNS = 2;
const MAX_LINES = 1500;
const SETUP_LIMIT = 15 * 60;
/** Training examples can run for days. Working for this long without an error counts as working. */
const RUN_LIMIT = Number(process.env.RUN_STEP_SECONDS) || 180;

/** Reads the guide out of git, never from checked-out files, so a link in the repo cannot escape. */
async function fetchGuide(repo: string): Promise<{ commit: string; path: string; text: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), "guide-"));
  const git = async (...args: string[]) =>
    (await exec("git", args, { cwd: dir, timeout: 120_000, maxBuffer: 1 << 24, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })).stdout;
  try {
    await git("clone", "--quiet", "--bare", "--depth", "1", `https://github.com/${repo}`, "repo.git").catch(() => {
      throw new EngineError(`Could not open github.com/${repo}. Check that the project exists and is public.`);
    });
    const files = (await git("-C", "repo.git", "ls-tree", "--name-only", "HEAD")).split("\n");
    const readme = files.find((f) => /^readme(\.(md|markdown|rst|txt))?$/i.test(f));
    if (!readme) throw new EngineError("This project has no README, so there is no guide to test.");
    return {
      commit: (await git("-C", "repo.git", "rev-parse", "HEAD")).trim(),
      path: readme,
      text: await git("-C", "repo.git", "show", `HEAD:${readme}`),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function startRun(repo: string): Promise<string> {
  if ([...runs.values()].filter((r) => !r.done).length >= MAX_RUNS)
    throw new EngineError(`${MAX_RUNS} projects are being tested right now. Try again when one finishes.`);
  await checkMachines();
  const guide = await fetchGuide(repo);
  const steps = readGuide(guide.text, repo, guide.commit);
  if (!steps) throw new EngineError(`${guide.path} has no commands to follow. Try a project with a setup section.`);

  const run: Run = {
    plan: {
      id: randomUUID().slice(0, 8),
      repo,
      commit: guide.commit.slice(0, 7),
      sample: false,
      machines: MACHINES.map(({ image: _, ...machine }) => machine),
      steps: steps.map(({ id, name }) => ({ id, name })),
    },
    report: { guidePath: guide.path, before: guide.text, after: guide.text, findings: [] },
    events: [],
    done: false,
    startedAt: Date.now(),
    listeners: new Set(),
  };
  runs.set(run.plan.id, run);
  void testGuide(run, steps);
  return run.plan.id;
}

type Unstamped = RunEvent extends infer E ? (E extends RunEvent ? Omit<E, "t"> : never) : never;

function emit(run: Run, event: Unstamped): void {
  const stamped = { t: Math.round((Date.now() - run.startedAt) / 100) / 10, ...event } as RunEvent;
  run.events.push(stamped);
  for (const listener of run.listeners) listener(stamped);
}

async function testGuide(run: Run, steps: GuideStep[]): Promise<void> {
  emit(run, { type: "attempt.started", attempt: 0 });
  await Promise.all(MACHINES.map((machine) => testMachine(run, steps, machine)));
  run.done = true;
  emit(run, { type: "run.finished" });
  await save(run).catch((error) => console.error("Could not save the run", error));
}

async function testMachine(run: Run, steps: GuideStep[], machine: TestMachine): Promise<void> {
  let container: Container | null = null;
  try {
    for (const step of steps) {
      const at = { attempt: 0, machine: machine.id, step: step.id };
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
        container ??= await Container.start(machine);
        for (const command of step.commands) {
          write("command", command);
          const limit = step.kind === "run" ? RUN_LIMIT : SETUP_LIMIT;
          const outcome = await container.exec(command, limit, (text) => write(isErrorLine(text) ? "error" : "output", text));
          if (outcome === "passed") continue;
          if (outcome === "timeout" && step.kind === "run") {
            write("success", `Still running without an error after ${limit / 60} minutes, so it was stopped here.`);
            continue;
          }
          const found =
            outcome === "timeout"
              ? { kind: "untested" as const, title: "This step took too long", cause: `It was stopped after ${limit / 60} minutes.`, fix: "Test it on a faster machine.", text: command }
              : diagnose(log, machine.python);
          if (log.length > MAX_LINES) emit(run, { type: "log", ...at, level: "error", text: found.text });
          addFinding(run.report.findings, found, machine.id, step.id);
          finish(found.kind === "untested" ? "untested" : "failed");
          return;
        }
        finish("passed");
      } catch (error) {
        console.error(error);
        write("error", "The test machine stopped working.");
        addFinding(run.report.findings, { kind: "untested", title: "The test machine stopped working", cause: "This is a problem on our side and says nothing about the guide.", fix: "Run the test again.", text: "The test machine stopped working." }, machine.id, step.id);
        finish("untested");
        return;
      }
    }
  } finally {
    await container?.remove();
  }
}
