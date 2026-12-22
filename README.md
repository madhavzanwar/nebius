# GPU Setup Checker

Paste a link to an AI project. Its setup guide is followed step by step on fresh CPU and GPU machines, broken steps are found, and the guide is fixed and tested again.

**Status:** real projects are tested on two CPU machines, and failures are explained by fixed rules. GPU machines, the Nebius model calls and automatic fixes are not connected yet. The sample run is scripted.

## Run it

Needs Node.js 22, git and Docker.

```bash
cd web
npm ci
npm run machines   # builds the Ubuntu test machines, once
npm run dev
```

Open http://localhost:3000. Without Docker, the sample run still works.

Testing a project runs its code. Each machine is a throwaway container with limits on memory, CPU and processes, and it gets no keys and no files from the host. It can still reach the network, so keep the server on your own computer and do not open it to the internet.

| Setting | Meaning | Default |
|---|---|---|
| `RUN_STEP_SECONDS` | How long a demo or training command may run. Reaching the limit without an error counts as working | 180 |
| `TEST_MACHINE_CA` | Path to a CA bundle the machines should trust, for networks that re-sign HTTPS | none |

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
| `web/engine/guide.ts` | Turns a README into steps |
| `web/engine/machine.ts` | Starts fresh machines and runs commands in them |
| `web/engine/diagnose.ts` | Explains why a step failed |
| `web/engine/engine.ts` | Runs the steps on every machine and records the result |
| `web/lib/run.ts` | The events the test engine sends, and how the UI reads them |
| `web/lib/sample.ts` | The made-up project and scripted run |
