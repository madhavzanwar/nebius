# GPU Setup Checker

Paste a link to an AI project. Its setup guide is followed step by step on fresh CPU and GPU machines, broken steps are found, and the guide is fixed and tested again.

**Status:** the interface works with a scripted sample run. The test engine, the Nebius model calls and the GPU machines are not connected yet.

## Run the interface

Needs Node.js 22.

```bash
cd web
npm ci
npm run dev
```

Open http://localhost:3000.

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
| `web/lib/run.ts` | The events the test engine will send, and how the UI reads them |
| `web/lib/sample.ts` | The made-up project and scripted run |
