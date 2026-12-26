import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { type LogLevel, type LogLine, machineStatus, replay, type RunEvent, type StepStatus } from "@/lib/run";
import { type Diagnosis, diagnose, diagnoseTimeout, failedTests, showsFailedTest, failedDownload, emptyHanded, hiddenError, isErrorLine } from "./diagnose";
import { Findings } from "./findings";
import { DEPENDENCY_FILE, installedVersions, isStale, newerThan, pinsOf, type Problem, type Project, proposeFix } from "./fix";
import { keepsRuns, forMachine, type GuideStep, guidePython, packageName, readGuide, withFiles, withImport } from "./guide";
import { checkMachines, Container, Downloads, EngineError, MACHINES, type TestMachine } from "./machine";
import { type Advice, askNemotron, nemotronEnabled } from "./nemotron";
import { comparePictures, findPictures, MAX_BYTES, type Outcome, pictureType, typeOutPictures } from "./pictures";
import { PYTHON_FILE } from "./python";
import { forget, type Run, runs, save } from "./store";

const exec = promisify(execFile);
const MAX_RUNS = 2;
/** How many tests may start within an hour. Each one uses the server for minutes, and Nemotron credits. */
const RUNS_PER_HOUR = Number(process.env.RUNS_PER_HOUR) || 20;
/** After this time no new fix is tried. */
const MAX_RUN_MINUTES = 90;
const MAX_LINES = 1500;
/** The diagnosis sees more of a log than the page does, but not without end. */
const MAX_KEPT = 10_000;
const MAX_GUIDE = 300_000;
const MAX_FIXES = 5;
const SETUP_LIMIT = Number(process.env.SETUP_STEP_SECONDS) || 30 * 60;
/** Training examples can run for days. Working for this long without an error counts as working. */
const RUN_LIMIT = Number(process.env.RUN_STEP_SECONDS) || 180;
/** The longer limit for a second run, when a later step needs a file that the first one had not made yet. */
const REPEAT_LIMIT = RUN_LIMIT * 5;

/** Files that a README names as the place with its instructions, such as `See [INSTALL.md](docs/INSTALL.md)`. */
export const linkedGuides = (readme: string, tree: string[], from = ""): string[] =>
  // A link that starts with / counts from the top of the project, and any other from the folder of the file with the link.
  [...new Set([...readme.replace(/\]\(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/[\w.-]+\//g, "](/").matchAll(/\]\(([\w./-]+\.(?:md|rst))(?:#[^)]*)?\)/g)].map((m) => (m[1].startsWith("/") ? path.posix.normalize(m[1].slice(1)) : path.posix.join(path.posix.dirname(from), m[1]))))]
    .filter((f) => tree.includes(f) && f !== from && (/install|develop|start|setup|usage|guide/i.test(f.split("/").pop()!) || /(^|\/)(manual|docs?|python[\w-]*)\/readme\.\w+$/i.test(f)))
    .slice(0, 5);

/** Reads the guide out of git, never from checked-out files, so a link in the repo cannot escape. */
export async function fetchProject(repo: string, commit?: string): Promise<Project & { commit: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), "guide-"));
  const { NEBIUS_API_KEY: _, ...withoutKey } = process.env;
  const git = async (...args: string[]) =>
    (await exec("git", args, { cwd: dir, timeout: 120_000, maxBuffer: 1 << 24, env: { ...withoutKey, GIT_TERMINAL_PROMPT: "0" } })).stdout;
  try {
    const url = `https://github.com/${repo}`;
    const download = async () => {
      // Only the few files that are read get downloaded, however big the project is.
      if (!commit) return git("clone", "--quiet", "--bare", "--depth", "1", "--filter=blob:none", url, "repo.git");
      await git("init", "--quiet", "--bare", "repo.git");
      await git("-C", "repo.git", "fetch", "--quiet", "--depth", "1", url, commit);
      return git("-C", "repo.git", "update-ref", "--no-deref", "HEAD", commit);
    };
    await download().catch(() => {
      throw new EngineError(`Could not open github.com/${repo}. Check that the project exists and is public.`);
    });
    const show = (file: string) => git("-C", "repo.git", "show", `HEAD:${file}`);
    const tree = (await git("-C", "repo.git", "ls-tree", "-r", "--name-only", "HEAD")).split("\n").filter(Boolean);
    let guidePath = tree.find((f) => /^readme(\.(md|markdown|rst|txt))?$/i.test(f));
    if (!guidePath) throw new EngineError("This project has no README, so there is no guide to test.");
    let guide = await show(guidePath);
    if (guide.length <= MAX_GUIDE && !readGuide(guide, repo, "HEAD"))
      // Some READMEs only point to the file with the instructions.
      for (const queue = linkedGuides(guide, tree), seen = new Set(queue); queue.length > 0; ) {
        const other = queue.shift()!;
        const text = await show(other);
        if (text.length > MAX_GUIDE) continue;
        if (!readGuide(text, repo, "HEAD")) {
          // The manual may be a list of links itself.
          for (const next of linkedGuides(text, tree, other)) if (seen.size < 10 && !seen.has(next)) {
            queue.push(next);
            seen.add(next);
          }
          continue;
        }
        [guidePath, guide] = [other, text];
        break;
      }
    if (guide.length > MAX_GUIDE) throw new EngineError(`${guidePath} is too long to read.`);
    const pictures = await Promise.all(
      findPictures(guide, tree, repo).map(async ({ path: file, line }) => {
        const options = { cwd: dir, timeout: 60_000, maxBuffer: MAX_BYTES + 1, encoding: "buffer" as const };
        const bytes = await exec("git", ["-C", "repo.git", "show", `HEAD:${file}`], options).then((r) => r.stdout, () => null);
        const mime = bytes && pictureType(bytes);
        return bytes && mime ? [{ path: file, line, mime, base64: bytes.toString("base64") }] : [];
      }),
    );
    const read = async (paths: string[]) => Object.fromEntries((await Promise.all(paths.map(async (p) => [p, await show(p)] as const))).filter(([, text]) => text.length <= MAX_GUIDE));
    return {
      commit: (await git("-C", "repo.git", "rev-parse", "HEAD")).trim(),
      guidePath,
      files: await read([guidePath, ...tree.filter((f) => DEPENDENCY_FILE.test(f))]),
      evidence: await read(tree.filter((f) => PYTHON_FILE.test(f))),
      tree,
      pictures: pictures.flat(),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Tests that are being prepared, and when the last ones started */
let preparing = 0;
let started: number[] = [];

/** Starts a test, or returns the one that is already running for this project. */
export async function startRun(repo: string): Promise<string> {
  const active = [...runs.values()].filter((r) => !r.done);
  const same = active.find((r) => r.plan.repo.toLowerCase() === repo.toLowerCase());
  if (same) return same.plan.id;
  // Counted before anything slow happens, so that many requests at once cannot all slip through.
  if (active.length + preparing >= MAX_RUNS) throw new EngineError(`${MAX_RUNS} projects are being tested right now. Try again when one finishes.`);
  started = started.filter((t) => Date.now() - t < 3_600_000);
  if (started.length >= RUNS_PER_HOUR) throw new EngineError("Too many tests were started in the last hour. Try again later.");
  preparing++;
  try {
    const id = await prepareRun(repo);
    started.push(Date.now());
    return id;
  } finally {
    preparing--;
  }
}

async function prepareRun(repo: string): Promise<string> {
  await checkMachines();
  const project = await fetchProject(repo);
  const { guidePath, commit } = project;
  const read = reader(project, repo, commit);
  let steps = read(project.files[guidePath]);
  let first: Project = project;
  if (!steps) {
    const typed = await typeOutPictures(project);
    steps = typed === null ? null : read(typed);
    if (typed !== null && steps) {
      first = { ...project, files: { ...project.files, [guidePath]: typed } };
      steps[0].note = "This guide shows its commands only in pictures. Nemotron typed them out.";
    }
  }
  if (!steps) throw new EngineError(`${guidePath} has no commands to follow. Try a project with a setup section.`);

  const run: Run = {
    plan: {
      id: randomUUID().slice(0, 8),
      repo,
      commit: commit.slice(0, 7),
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
  void testAndFix(run, project, first, commit, steps);
  return run.plan.id;
}

/** Reads a version of the project's guide into steps. */
function reader(original: Project, repo: string, commit: string): (guide: string) => GuideStep[] | null {
  const pypiName = packageName(original.files);
  return (guide) => withImport(withFiles(readGuide(guide, repo, commit, pypiName), repo, commit, original.tree), repo, original.tree, pypiName);
}

const names = (steps: GuideStep[]) => steps.map(({ id, name }) => ({ id, name }));

type Unstamped = RunEvent extends infer E ? (E extends RunEvent ? Omit<E, "t"> : never) : never;

function emit(run: Run, event: Unstamped): void {
  const stamped = { t: Math.round((Date.now() - run.startedAt) / 100) / 10, ...event } as RunEvent;
  run.events.push(stamped);
  for (const listener of run.listeners) listener(stamped);
}

/** Tests the guide, fixes what it can, and starts over on new machines until nothing more can be fixed. */
async function testAndFix(run: Run, original: Project, first: Project, commit: string, firstSteps: GuideStep[]): Promise<void> {
  const findings = new Findings();
  const seen: MachineProblem[][] = [];
  const versions = [first];
  const outcomes = new Map<number, Outcome & { steps: GuideStep[] }>();
  const downloads = new Downloads();
  const read = reader(original, run.plan.repo, commit);
  let steps = firstSteps;
  try {
    for (let attempt = 0; ; attempt++) {
      const project = versions[attempt];
      emit(run, { type: "attempt.started", attempt, ...(attempt > 0 && { steps: names(steps) }) });
      const problems = (await Promise.all(MACHINES.map((m) => testMachine(run, downloads, attempt, project, original, forMachine(steps, m), m, outcomes)))).filter((p) => p !== null);
      for (const p of problems) findings.add(attempt, p);
      seen.push(problems);
      if (attempt === MAX_FIXES || Date.now() - run.startedAt > MAX_RUN_MINUTES * 60_000) break;

      const works = MACHINES.find((m) => !problems.some((p) => p.machine === m.id));
      const versionsOn = (machine: string) => installedVersions(run.events.flatMap((e) => (e.type === "log" && e.attempt === attempt && e.machine === machine ? [e.text] : [])));
      const compared = problems.map((p) => (works ? { ...p, workedWith: newerThan(versionsOn(p.machine), versionsOn(works.id)) } : p));
      const next = await fixRound(project, compared, steps, findings, attempt, (now, p) => {
        const machine = MACHINES.find((m) => m.id === p.machine)!;
        return askNemotron(now, p, forMachine(steps, machine), guidePython(steps) ?? machine.python, (guide) => {
          const changed = read(guide);
          return changed && forMachine(changed, machine);
        });
      });
      const nextSteps = next === project ? null : read(next.files[next.guidePath]);
      if (!nextSteps) break;
      // A change that a reader of the guide would not notice cannot give another result.
      const unnoticed = Object.entries(next.files).every(([path, text]) => path === next.guidePath || text === project.files[path]) && JSON.stringify(nextSteps) === JSON.stringify(steps);
      if (unnoticed || !keepsRuns(steps, nextSteps)) break;
      emit(run, { type: "fix.started" });
      versions.push(next);
      steps = nextSteps;
    }
  } catch (error) {
    console.error("The run stopped early", error);
  } finally {
    await downloads.remove();
  }

  const best = bestAttempt(run, seen);
  run.report = {
    guidePath: original.guidePath,
    // Commands typed out from a picture are no fix by themselves.
    changes: best === 0 ? [] : Object.entries(versions[best].files)
      .filter(([path, after]) => after !== original.files[path])
      .map(([path, after]) => ({ path, before: original.files[path], after })),
    findings: findings.report(best),
    pictures: outcomes.has(best) ? await comparePictures(versions[best], outcomes.get(best)!.steps, outcomes.get(best)!) : [],
  };
  run.done = true;
  emit(run, { type: "run.finished", best });
  await save(run).then(() => forget(run.plan.id), (error) => console.error("Could not save the run", error));
}

/** Fixes every problem of one round at once. The rules go first, and the model is asked about the rest. */
export async function fixRound(
  project: Project,
  problems: MachineProblem[],
  steps: GuideStep[],
  findings: Findings,
  attempt: number,
  ask: (project: Project, problem: MachineProblem) => Promise<Advice | null>,
): Promise<Project> {
  let next = project;
  /** What already happened to a command in this round */
  const done = new Map<string, string>();
  const worked = MACHINES.filter((m) => !problems.some((p) => p.machine === m.id)).map((m) => m.python);
  /** Set when this round changed the Python. The other problems were seen on the old one, so they are tested again first. */
  let newPython: string | undefined;
  for (const p of findings.unique(problems)) {
    if (p.diagnosis.kind === "untested") continue;
    if (newPython) {
      findings.applied(attempt, p, newPython);
      continue;
    }
    let fix = proposeFix(next, { ...p, worked }, steps);
    const shared = done.get(p.command);
    if (!fix && shared) {
      // One change can solve two problems of the same command. The next test shows if it did.
      findings.applied(attempt, p, shared);
      continue;
    }
    if (!fix) {
      const advice = await ask(next, p);
      if (!advice) continue;
      findings.explain(p, advice);
      fix = advice.files && { description: advice.fix, files: advice.files };
    }
    if (!fix) continue;
    next = { ...next, files: { ...next.files, ...fix.files } };
    findings.applied(attempt, p, fix.description);
    done.set(p.command, fix.description);
    if (fix.python) newPython = fix.description;
  }
  return next;
}

/** What this test machine lacks. The guide got as far as it can here, unlike with a crash or a full disk, which may come at any time. */
const LACKING = /^(This step needs a GPU|Could not reach |A download was refused|This machine does not have )/;

/**
 * The first attempt with the most working machines. One that breaks a machine that worked before never counts.
 * When no attempt makes more machines work, the first one counts that has only things left which the machines lack.
 */
export function bestAttempt(run: Pick<Run, "plan" | "events">, problems: Pick<MachineProblem, "diagnosis" | "machine">[][]): number {
  const { attempts } = replay(run.plan, run.events);
  const works = attempts.map((a) => run.plan.machines.filter((m) => machineStatus(a, m.id) === "passed").map((m) => m.id));
  const best = works.reduce((best, ids, i) => (ids.length > works[best].length && works[0].every((id) => ids.includes(id)) ? i : best), 0);
  if (best > 0 || !problems[0]?.some((p) => p.diagnosis.kind !== "untested")) return best;
  const further = attempts.findIndex(
    (_, i) => i > 0 && works[0].every((id) => works[i].includes(id)) && problems[i]?.length > 0 && problems[i].every((p) => p.diagnosis.kind === "untested" && LACKING.test(p.diagnosis.title)),
  );
  return Math.max(further, 0);
}

/** A demo or training command that we stopped before it was done */
interface CutShort {
  name: string;
  command: string;
  /** The state of the shell just before the command */
  state: number;
  /** How its second, longer run ended. A command gets only one. */
  repeated?: string;
}

/** An example that starts more Python processes needs a file, because each of them reads the code again. */
export const asFile = (command: string): string => {
  const code = command.match(/^python3 - <<'END_OF_EXAMPLE'\n([\s\S]*\nEND_OF_EXAMPLE)$/)?.[1];
  return code && /\bspawn\b|\bmultiprocessing\b|\bnum_workers\b/.test(code) ? `cat > guide_example.py <<'END_OF_EXAMPLE'\n${code}\npython3 guide_example.py` : command;
};

/** A file that is missing because we stopped the command that would have made it is not the guide's fault. */
export function afterCut(found: Diagnosis, cutShort: Pick<CutShort, "name" | "repeated"> | null): Diagnosis {
  // Training makes models and data. A script that is missing was never there.
  if (!cutShort || found.rule !== "missing-file" || /\.(py|sh)$/.test(found.subject ?? "")) return found;
  return {
    kind: "untested",
    rule: "other",
    title: `${found.title.replace(/ does not exist$/, "")} was not ready yet`,
    cause: `We stopped "${cutShort.name}" early to save time, and this step may need the file it makes at the end.${cutShort.repeated ? ` ${cutShort.repeated}` : ""}`,
    fix: "Test it with a longer time limit.",
    text: found.text,
  };
}

/** Runs the command that was cut short once more, until it has made the file. Returns true if the file is there now. */
async function finishCut(container: Container, cut: CutShort, file: string, write: (level: LogLevel, text: string) => void): Promise<boolean> {
  const minutes = REPEAT_LIMIT / 60;
  const here = container.state;
  const full = await container.fullPath(file);
  write("output", `${file} is not there yet, because we stopped "${cut.name}" after ${RUN_LIMIT / 60} minutes. Running that command again for up to ${minutes} minutes, until the file is there.`);
  write("command", cut.command);
  container.state = cut.state;
  const outcome = await container.execUntil(full, cut.command, REPEAT_LIMIT, (text) => write(isErrorLine(text) ? "error" : "output", text));
  container.state = here;
  const done = outcome === "ready" || outcome === "passed";
  cut.repeated =
    outcome === "failed" ? "When we ran it again for longer, it stopped with an error."
    : outcome === "timeout" ? `It had not made the file after ${minutes} minutes of a second run either.`
    : "It ran again for longer.";
  write("output", done ? `"${cut.name}" ${outcome === "ready" ? "has made the file, so it was stopped here" : "ran to its end"}. Trying this step again.` : cut.repeated);
  return done;
}

/** Asks pip on the test machine which pinned versions are too old to have a ready-made file for its Python. */
async function stalePins(container: Container, command: string, files: Project["files"]): Promise<string[]> {
  const stale: string[] = [];
  for (const { name, version } of pinsOf(command, files).slice(0, 40)) {
    let output = "";
    // There is no version 0, so nothing is installed and pip lists what it has.
    await container.exec(`pip3 install --no-deps --only-binary :all: '${name}==0'`, 60, (line) => (output += `${line}\n`));
    if (isStale(version, output)) stale.push(`${name}==${version}`);
  }
  return stale;
}

type MachineProblem = Problem & { machine: string };

/** Follows the steps on one fresh machine. Returns the problem that stopped it, or null if all steps worked. */
export async function testMachine(
  run: Run,
  downloads: Downloads,
  attempt: number,
  project: Project,
  original: Project,
  steps: GuideStep[],
  machine: TestMachine,
  outcomes: Map<number, Outcome & { steps: GuideStep[] }>,
): Promise<MachineProblem | null> {
  let container: Container | null = null;
  /** The last demo or training command we stopped before it was done */
  let cutShort: CutShort | null = null;
  const output: Outcome["output"] = [];
  const python = guidePython(steps) ?? machine.python;
  try {
    for (const step of steps) {
      const at = { attempt, machine: machine.id, step: step.id };
      const log: LogLine[] = [];
      let count = 0;
      /** Where the last try of a command begins in the log */
      let from = 0;
      const write = (level: LogLevel, text: string) => {
        log.push({ level, text });
        count++;
        // The start and the end of a log say the most.
        if (log.length > MAX_KEPT) {
          log.splice(MAX_KEPT / 4, MAX_KEPT / 4);
          from = Math.max(Math.min(from, MAX_KEPT / 4), from - MAX_KEPT / 4);
        }
        if (count <= MAX_LINES) emit(run, { type: "log", ...at, level, text });
        else if (count === MAX_LINES + 1) emit(run, { type: "log", ...at, level: "output", text: "Log shortened here." });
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
          const typed = asFile(command.replace(/^(?=apt(-get)?\s)/, "sudo "));
          const follow = () => container!.exec(typed, limit, (text) => write(isErrorLine(text) ? "error" : "output", text), { longest: Math.max(limit, SETUP_LIMIT) });
          const state = container.state;
          from = 0;
          let outcome = await follow();
          if (outcome === "failed" && /\bapt(-get)?\s/.test(typed) && log.some((l) => /^E: Failed to fetch .*\b404\b/.test(l.text))) {
            // Our image is older than Ubuntu's latest packages, which says nothing about the guide.
            write("output", "The package list of this machine was out of date. It was updated, and the command runs again.");
            await container.exec("sudo apt-get update", 300, () => {});
            from = log.length;
            write("command", command);
            outcome = await follow();
          }
          if (outcome === "failed" && cutShort && !cutShort.repeated) {
            const missing = diagnose(log, python);
            if (afterCut(missing, cutShort) !== missing && missing.subject && (await finishCut(container, cutShort, missing.subject, write))) {
              container.state = state;
              from = log.length;
              write("command", command);
              outcome = await follow();
            }
          }
          let failing = outcome === "timeout" && step.kind === "run" && showsFailedTest(log.slice(from));
          if (failing) {
            write("output", "A test failed before the time limit. The tests run again and stop at the first failure, to show its reason.");
            from = log.length;
            outcome = await container.exec(`export PYTEST_ADDOPTS=-x\n${typed}`, limit, (text) => write(isErrorLine(text) ? "error" : "output", text));
            failing = outcome !== "failed";
          }
          const works = !failing && (outcome === "passed" || (outcome === "timeout" && step.kind === "run"));
          // A demo without its data, or one that only prints errors, shows nothing, even when it ends without an error code.
          const broken = works && step.kind === "run" ? (failedDownload(log.slice(from)) ?? (/\.sh\b/.test(command) ? emptyHanded(log.slice(from)) : null) ?? hiddenError(log.slice(from), python)) : null;
          if (outcome === "passed" && !broken) continue;
          if (works && !broken) {
            write("success", `Still running without an error after ${limit / 60} minutes, not counting downloads, so it was stopped here.`);
            cutShort = { name: step.name, command: typed, state };
            continue;
          }
          const late = outcome === "downloading";
          const found: Diagnosis = broken ?? (failing ? failedTests(command) : null) ??
            (outcome === "timeout" || late
              ? diagnoseTimeout(log.slice(from), command, (late ? SETUP_LIMIT : limit) / 60, python, late)
              : afterCut(diagnose(log.slice(from), python), cutShort));
          if (count > MAX_LINES) emit(run, { type: "log", ...at, level: "error", text: found.text });
          finish(found.kind === "untested" ? "untested" : "failed");
          const stale = found.rule === "old-pin" || found.rule === "no-version" ? await stalePins(container, command, project.files) : [];
          return { diagnosis: found, step, command, log, stale, machine: machine.id };
        }
        if (step === steps[0]) {
          const changed = Object.keys(project.files).filter((path) => project.files[path] !== original.files[path]);
          for (const path of changed) {
            // A machine that starts in an empty folder has none of the project's folders.
            const written = await container.exec(`mkdir -p "$(dirname '${path}')" && cat > '${path}'`, 30, () => {}, { input: project.files[path] });
            if (written !== "passed") throw new Error(`Could not write ${path}`);
          }
          if (changed.length > 0) write("output", `Put in the fixed version of ${changed.join(" and ")}.`);
          if (project.pictures?.length) await container.mark();
        }
        if (step.kind === "run") output.push({ step: step.name, lines: log.filter((l) => l.level !== "command").slice(-60).map((l) => l.text.slice(0, 300)) });
        finish("passed");
      } catch (error) {
        console.error(error);
        const reason = error instanceof EngineError ? error.message : "The test machine stopped working.";
        write("error", reason);
        const diagnosis: Diagnosis = {
          kind: "untested",
          rule: "other",
          title: "The test machine stopped working",
          cause: "This is a problem on our side and says nothing about the guide.",
          fix: "Run the test again.",
          text: reason,
        };
        finish("untested");
        return { diagnosis, step, command: "", log, machine: machine.id };
      }
    }
    // One working machine is enough to compare with the guide's pictures.
    if (container && project.pictures?.length && nemotronEnabled() && !outcomes.has(attempt)) {
      outcomes.set(attempt, { steps, output, made: [] });
      const made = await container.newPictures().catch(() => []);
      outcomes.set(attempt, { steps, output, made: made.flatMap(({ path, bytes }) => {
        const mime = pictureType(bytes);
        return mime ? [{ path, mime, base64: bytes.toString("base64") }] : [];
      }) });
    }
    return null;
  } finally {
    await container?.remove();
  }
}
