import type { LogLevel, RunEvent, RunPlan, RunReport } from "./run";

/** A made-up project and a scripted run, used to show the UI before the test engine exists. */
export const samplePlan: RunPlan = {
  id: "sample",
  repo: "example-lab/tiny-diffusion",
  commit: "4f1c9ae",
  sample: true,
  machines: [
    { id: "py310-cpu", python: "3.10", os: "Ubuntu 22.04", gpu: null },
    { id: "py312-cpu", python: "3.12", os: "Ubuntu 24.04", gpu: null },
    { id: "py310-gpu", python: "3.10", os: "Ubuntu 22.04", gpu: "NVIDIA L40S" },
    { id: "py312-gpu", python: "3.12", os: "Ubuntu 24.04", gpu: "NVIDIA L40S" },
  ],
  steps: [
    { id: "clone", name: "Clone the project" },
    { id: "venv", name: "Create environment" },
    { id: "torch", name: "Install PyTorch" },
    { id: "deps", name: "Install packages" },
    { id: "demo", name: "Run the demo" },
    { id: "device", name: "Check the device used" },
  ],
};

const before = `## Setup

Requires Python 3.10.

\`\`\`bash
git clone https://github.com/example-lab/tiny-diffusion
cd tiny-diffusion
python -m venv .venv && source .venv/bin/activate
pip install torch==1.13.1 --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
python demo.py --prompt "a red bicycle"
\`\`\`

The image is saved to \`out/demo.png\`.
`;

const after = before
  .replace("Requires Python 3.10.", "Requires Python 3.10 to 3.12.")
  .replace("pip install torch==1.13.1 --index-url https://download.pytorch.org/whl/cpu", "pip install torch==2.2.2");

export const sampleReport: RunReport = {
  guidePath: "README.md",
  changes: [{ path: "README.md", before, after }],
  findings: [
    {
      kind: "guide",
      title: "The model never used the GPU",
      cause:
        "The guide installs PyTorch from the CPU-only download page. The demo finishes without an error, but it runs on the CPU of a GPU machine.",
      fix: "Install PyTorch from the default index, which includes GPU support on Linux.",
      outcome: "fixed",
      stillOn: [],
      machines: ["py310-gpu"],
      evidence: { attempt: 0, machine: "py310-gpu", step: "device", text: "expected cuda, but the demo ran on cpu" },
    },
    {
      kind: "guide",
      title: "PyTorch does not install on Python 3.12",
      cause: "The guide pins torch 1.13.1, which was never released for Python 3.12.",
      fix: "Pin torch 2.2.2, which has downloads for Python 3.10 and 3.12.",
      outcome: "fixed",
      stillOn: [],
      machines: ["py312-cpu", "py312-gpu"],
      evidence: {
        attempt: 0,
        machine: "py312-cpu",
        step: "torch",
        text: "ERROR: No matching distribution found for torch==1.13.1",
      },
    },
  ],
};

type Line = [LogLevel, string];

function script(attempt: number, machineId: string): { step: string; seconds: number; lines: Line[]; fails?: true }[] {
  const gpu = machineId.endsWith("gpu");
  const python = machineId.startsWith("py310") ? "3.10" : "3.12";
  const tag = `cp${python.replace(".", "")}`;
  const fixed = attempt === 1;
  const device = gpu && fixed ? "cuda" : "cpu";
  const torch = fixed ? "2.2.2" : "1.13.1+cpu";

  const install: { step: string; seconds: number; lines: Line[]; fails?: true } = fixed
    ? {
        step: "torch",
        seconds: gpu ? 58 : 52,
        lines: [
          ["command", "pip install torch==2.2.2"],
          ["output", "Collecting torch==2.2.2"],
          ["output", `  Downloading torch-${torch}-${tag}-${tag}-manylinux1_x86_64.whl`],
          ["output", "Installing collected packages: sympy, networkx, jinja2, torch"],
          ["success", `Successfully installed torch-${torch}`],
        ],
      }
    : {
        step: "torch",
        seconds: python === "3.12" ? 6 : gpu ? 31 : 34,
        lines: [
          ["command", "pip install torch==1.13.1 --index-url https://download.pytorch.org/whl/cpu"],
          ["output", "Looking in indexes: https://download.pytorch.org/whl/cpu"],
          ...(python === "3.12"
            ? ([
                ["error", "ERROR: Could not find a version that satisfies the requirement torch==1.13.1"],
                ["output", "       (from versions: 2.2.0+cpu, 2.2.1+cpu, 2.2.2+cpu, 2.3.0+cpu, 2.3.1+cpu)"],
                ["error", "ERROR: No matching distribution found for torch==1.13.1"],
              ] as Line[])
            : ([
                ["output", "Collecting torch==1.13.1"],
                ["output", "  Downloading torch-1.13.1+cpu-cp310-cp310-linux_x86_64.whl"],
                ["success", "Successfully installed torch-1.13.1+cpu"],
              ] as Line[])),
        ],
        ...(python === "3.12" ? { fails: true as const } : {}),
      };

  return [
    {
      step: "clone",
      seconds: 3,
      lines: [
        ["command", "git clone https://github.com/example-lab/tiny-diffusion"],
        ["output", "Cloning into 'tiny-diffusion'..."],
        ["output", "Receiving objects: 100% (212/212), done."],
      ],
    },
    {
      step: "venv",
      seconds: 5,
      lines: [
        ["command", "python -m venv .venv && source .venv/bin/activate"],
        ["output", `Using Python ${python}`],
      ],
    },
    install,
    {
      step: "deps",
      seconds: 19,
      lines: [
        ["command", "pip install -r requirements.txt"],
        ["output", "Collecting diffusers, transformers, safetensors, pillow"],
        ["success", "Successfully installed 14 packages"],
      ],
    },
    {
      step: "demo",
      seconds: device === "cuda" ? 9 : 47,
      lines: [
        ["command", 'python demo.py --prompt "a red bicycle"'],
        ["output", "Loading model weights"],
        ["output", "Sampling 20 steps"],
        ["success", "Saved out/demo.png"],
      ],
    },
    {
      step: "device",
      seconds: 2,
      lines: [
        ["command", "check which device the demo used"],
        ["output", `torch ${torch}, cuda available: ${device === "cuda" ? "True" : "False"}`],
        gpu && device === "cpu"
          ? ["error", "expected cuda, but the demo ran on cpu"]
          : ["success", `the demo ran on ${device}, as expected`],
      ],
      ...(gpu && device === "cpu" ? { fails: true as const } : {}),
    },
  ];
}

function buildEvents(): RunEvent[] {
  const events: RunEvent[] = [];
  const runAttempt = (attempt: number, start: number): number => {
    events.push({ t: start, type: "attempt.started", attempt });
    let latest = start;
    samplePlan.machines.forEach((machine, index) => {
      let t = start + 1 + index;
      for (const { step, seconds, lines, fails } of script(attempt, machine.id)) {
        const at = { attempt, machine: machine.id, step };
        events.push({ t, type: "step.started", ...at });
        lines.forEach(([level, text], i) =>
          events.push({ t: t + (seconds * i) / lines.length, type: "log", ...at, level, text }),
        );
        t += seconds;
        events.push({ t, type: "step.finished", ...at, status: fails ? "failed" : "passed" });
        if (fails) break;
      }
      latest = Math.max(latest, t);
    });
    return latest;
  };

  const firstEnd = runAttempt(0, 0);
  events.push({ t: firstEnd + 1, type: "fix.started" });
  const secondEnd = runAttempt(1, firstEnd + 16);
  events.push({ t: secondEnd + 1, type: "run.finished" });
  // Array.prototype.sort is stable, so events that share a time keep their order.
  return events.sort((a, b) => a.t - b.t);
}

export const sampleEvents = buildEvents();
