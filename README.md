# GPU Setup Checker

Paste a link to an AI project. Its setup guide is followed step by step on fresh CPU and GPU machines, broken steps are found, and the guide is fixed and tested again.

**Status:** real projects are tested on two CPU machines. Failures are explained and fixed by fixed rules, and every fix is tested again on new machines. GPU machines and the Nebius model calls are not connected yet. The sample run is scripted.

## Run it

Needs Node.js 22, git and Docker.

```bash
cd web
npm ci
npm run machines   # builds the Ubuntu test machines, once
npm run dev
```

Open http://localhost:3000. Without Docker, the sample run still works.

Testing a project runs its code. Each machine is a throwaway container, and the machines of one run share only their pip downloads. Every machine has limits on memory, CPU and processes, and it gets no keys and no files from the host. It can still reach the network, so keep the server on your own computer and do not open it to the internet.

| Setting | Meaning | Default |
|---|---|---|
| `RUN_STEP_SECONDS` | How long a demo or training command may run. Reaching the limit without an error counts as working | 180 |
| `SETUP_STEP_SECONDS` | How long an install command may run. Reaching the limit counts as "Not tested" | 1800 |
| `NEBIUS_API_KEY` | Key for Nebius Token Factory. Without it, only the fixed rules look for fixes | none |
| `NEBIUS_MODEL` | The model that is asked | `nvidia/Nemotron-3.5-Super-VL` |
| `TEST_MACHINE_CA` | Path to a CA bundle the machines should trust, for networks that re-sign HTTPS | none |

Settings go in `web/.env.local`, which git ignores. Copy `web/.env.example` to start. The key stays on the server and never reaches the browser or a test machine. Check the key with `npm run nemotron`.

## How a fix is made

1. Fixed rules solve the problems they know with the smallest change. For the rest, Nemotron on Nebius Token Factory reads the log and the guide, explains the cause and may propose a change.
   Its explanation is kept only if it quotes a real line of the log. Its change is tested only if it keeps every step, adds no new web address and installs no unknown package.
2. The changed guide is read again from the start and followed on new machines. A new problem starts another round, up to four fixes.
3. The report recommends the attempt with the most working machines. If a fix breaks a machine that worked before, or helps none, there is no patch.

Only the README and dependency lists (`requirements*.txt`, `setup.py`, `setup.cfg`, `pyproject.toml`) can change, never the project's code. A missing package is added only if the project lists it or it is on a short list of well-known ones, because an unknown name on PyPI could be harmful.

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
| `web/engine/guide.ts` | Turns a README into steps |
| `web/engine/machine.ts` | Starts fresh machines and runs commands in them |
| `web/engine/diagnose.ts` | Explains why a step failed |
| `web/engine/fix.ts` | Proposes the smallest change that solves a problem |
| `web/engine/findings.ts` | Tracks which problems are really gone after a fix |
| `web/engine/engine.ts` | Tests, fixes and tests again, then picks the best guide |
| `web/lib/run.ts` | The events the test engine sends, and how the UI reads them |
| `web/lib/sample.ts` | The made-up project and scripted run |
