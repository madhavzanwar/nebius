# GPU Setup Checker

Paste a link to an AI project. Its setup guide is followed step by step on fresh CPU and GPU machines, broken steps are found, and the guide is fixed and tested again.

**Status:** real projects are tested on two CPU machines. Failures are explained and fixed by fixed rules first and by Nemotron after that, and every fix is tested again on new machines. The Nemotron calls are written but have only run against stand-in answers so far. GPU machines are not connected yet. The homepage shows a recording of a real run on [tkipf/pygcn](https://github.com/tkipf/pygcn).

## Run it

Needs Node.js 22, git and Docker.

```bash
cd web
npm ci
npm run machines   # builds the Ubuntu test machines, once and again after an update
npm run dev
```

Open http://localhost:3000. Without Docker, the recorded run on the homepage still works.

Testing a project runs its code, so the test machines are closed off:

- Each machine is a throwaway container with limits on memory, CPU, processes and output. It gets no keys and no files from the host. The machines of one run share only their pip downloads.
- It can reach websites (ports 80 and 443) and name servers, and nothing else: not this computer, not its local network, not a cloud provider's internal address, not the other machines. The rules are set before each test. If that fails, no test starts.
- At most two tests run at once. The number per hour is limited, a test tries no new fix after 90 minutes, and a machine is stopped before the disk is full.

A container shares the kernel of its host. Before you open the server to the internet, put it on a computer of its own with nothing else on it, use [gVisor](https://gvisor.dev) (`TEST_MACHINE_RUNTIME=runsc`), and put a proxy with HTTPS and a limit per visitor in front. The server has no accounts: everyone who can open it can start a test, and all of them share the limits.

| Setting | Meaning | Default |
|---|---|---|
| `RUN_STEP_SECONDS` | How long a demo or training command may run. Time spent on downloads does not count towards it. Reaching the limit without an error counts as working. If a download in it failed, or is still going on after `SETUP_STEP_SECONDS`, the step is "Not tested". If a later step needs a file that was not made yet, the command runs once more, for up to five times as long | 180 |
| `SETUP_STEP_SECONDS` | How long an install command may run. Reaching the limit counts as "Not tested", unless pip said that it was still searching for versions that fit together. That is a problem of the guide | 1800 |
| `NEBIUS_API_KEY` | Key for Nebius Token Factory. Without it, only the fixed rules look for fixes | none |
| `NEBIUS_MODEL` | The model that is asked | `nvidia/Nemotron-3.5-Super-VL` |
| `RUNS_PER_HOUR` | How many tests may start within an hour, by everyone together | 20 |
| `MIN_FREE_DISK_GB` | A machine is stopped when less disk than this is free | 8 |
| `TEST_MACHINE_RUNTIME` | Another Docker runtime for the machines, such as `runsc` from gVisor | Docker's own |
| `TEST_MACHINE_CA` | Path to a CA bundle the machines should trust, for networks that re-sign HTTPS | none |
| `TEST_MACHINE_PIP_INDEX` | Address of a pip mirror, such as proxpi or devpi, so big packages are fetched once | none |
| `SITE_URL` | The public address of the site. Previews of shared links need it, already during the build | `http://localhost:3000` |
| `TEST_MACHINE_HOSTS` | Fixed addresses for hosts that are only reachable through a relay, as `host=ip,host=ip` | none |

Settings go in `web/.env.local`, which git ignores. Copy `web/.env.example` to start. The key stays on the server and never reaches the browser or a test machine. Check the key with `npm run nemotron`.

## CPU and GPU commands

Many guides show a command for a GPU and further down the same one for a CPU, with an option such as `--device=cpu`. A machine without a GPU gets the guide's own CPU command, and the log says so. If the guide has none, the command stays as it is.

## Guides that only install

An install without errors does not show that a project works. When a guide runs nothing, the checker also imports the project's own package, and the log says that this step is ours.

## Several ways to install, and examples that show only a part

Many guides offer pip, conda and the source one after another. The checker follows the first way it can, like a reader would. When the README only points to another file with the instructions, that file is followed, also when it is a manual that points further.

Guides that use [uv](https://github.com/astral-sh/uv) expect it to be there, so the checker installs it first, in a place of its own, and the log says so.

An example that uses names it never makes, or files that only the reader has, cannot run as it is. It is left out, and the guide is not blamed for it. The same goes for commands with `/path/to/data`, with a variable that the guide never sets, or with a name such as `DATASET_NAME`. A picture or text file that the example opens is taken from the project when it is there, and the log says so.

## Errors that a program hides

Some programs catch every error, print it and end as if all was well. A demo does not count as working when its last words are an error, when it printed the same error again and again, or when a download in it failed. Measured values such as `Mean Squared Error: 13.2`, well-known harmless messages and a single error on the way do not count.

The error of a command in a pipe, such as `python a.py | tee log`, counts as well. A program that still runs after three minutes counts as working, but not when it is a test run in which a test has already failed.

## How a fix is made

1. Fixed rules solve the problems they know with the smallest change. For the rest, Nemotron on Nebius Token Factory reads the log and the guide, explains the cause and may propose a change.
   Its explanation is kept only if it quotes a real line of the log. Its change is tested only if it keeps every step, adds no new web address and installs no unknown package.
   When the code does not match an installed package, and another machine worked with an older version of it, the guide gets that version as its limit.
   When the log shows that the project does not run on this Python version, and changing the pins cannot help or did not, the last resort is an environment with another Python. The guide then installs it with [uv](https://github.com/astral-sh/uv), which needs no change to the system. The version comes from evidence, in this order: a Python where the same steps worked, a version the project names (`tox.ini`, CI files, package data, README), the closest version that the error allows. uv offers Python 3.8 and newer.
   Code for TensorFlow 1 or for TensorFlow 2.3 and older gets Python 3.7 or 3.8 in the same way, together with the versions of protobuf and keras that fit. Python 3.7 needs a version of uv before 0.7.
   A package that needs another one while it is built, such as PyTorch, is built inside the environment. When a program says which package or version it wants, the guide gets it, but only if it is a well-known one, an extra of something the guide installs, or a limit for a package that is there already.
2. The changed guide is read again from the start and followed on new machines. A change after which the guide no longer runs one of its own steps is thrown away, because a guide without its last step would seem to work. A new problem starts another round, up to five fixes.
3. The report recommends the attempt with the most working machines. If a fix breaks a machine that worked before, or helps none, there is no patch. One exception: when the changes got past every problem and only something is left that the test machine lacks, such as a GPU, the patch is offered, and the report says that the last step is not tested.

Only the README and dependency lists (`requirements*.txt`, `setup.py`, `setup.cfg`, `pyproject.toml`) can change, never the project's code. A missing package is added only if the project lists it, its setup file or `environment.yml` names it, or it is on a short list of well-known ones, because an unknown name on PyPI could be harmful.

## What Nemotron does with pictures

- **Commands in screenshots.** If a guide has no commands in its text, Nemotron types out the ones in its terminal screenshots, and the normal test follows.
- **Expected results.** When every step worked, Nemotron compares the guide's pictures with the output and pictures of the run. A claim is shown only if it quotes the output or names a picture the run made. It never changes the test result.

Only PNG, JPEG and WebP files inside the project's own repository are read, at most four.

## The test set

`web/engine/eval/cases.json` holds 21 failures from real test runs of 11 public projects, each with the log and the right answer.

```bash
cd web
npm run eval
```

It scores two things for each failure: whether the explanation names the real cause, and whether the change is right. The fixed rules get 21 of 21, but they were written with these failures in view, so that number only shows that the scoring works. Nemotron gets no answers and no rules, so its number is the one that counts.

## Check a change

```bash
cd web
npm test
npm run typecheck
npm run build
```

## Where things are

| Path | What it holds |
|---|---|
| `design.md` | Design rules for the interface |
| `web/app` | The three screens: home, run, report |
| `web/components` | Matrix, log viewer, guide diff and smaller parts |
| `web/engine/nemotron.ts` | Asks Nemotron, and checks its answer |
| `web/engine/pictures.ts` | Finds, reads and compares the pictures of a guide |
| `web/engine/eval` | The test set and its scoring |
| `web/engine/guide.ts` | Turns a README into steps |
| `web/engine/example.ts` | Tells a whole example from a part of one |
| `web/engine/machine.ts` | Starts fresh machines and runs commands in them |
| `web/engine/diagnose.ts` | Explains why a step failed |
| `web/engine/fix.ts` | Proposes the smallest change that solves a problem |
| `web/engine/python.ts` | Picks another Python version from evidence |
| `web/engine/findings.ts` | Tracks which problems are really gone after a fix |
| `web/engine/engine.ts` | Tests, fixes and tests again, then picks the best guide |
| `web/lib/run.ts` | The events the test engine sends, and how the UI reads them |
| `web/engine/network.ts` | The network rules that close off the test machines |
| `web/lib/example-run.json` | The recorded real run on the homepage, as the engine saved it. Only its id was changed |

## License

MIT, see [LICENSE](LICENSE).
