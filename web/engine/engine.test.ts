import { describe, expect, it } from "vitest";
import type { Finding } from "@/lib/run";
import { addFinding, diagnose, isErrorLine } from "./diagnose";
import { readGuide } from "./guide";

const read = (markdown: string) => readGuide(markdown, "acme/Tiny-Model", "abc123")!;
const names = (markdown: string) => read(markdown).map((s) => s.name);
const block = (body: string, language = "") => `\`\`\`${language}\n${body}\n\`\`\``;

describe("reading a guide", () => {
  it("follows indented commands and ignores a table of contents", () => {
    const guide = "# X\n    + [Install](#install)\n## Installation\n    $ git clone https://github.com/acme/Tiny-Model\n    $ cd Tiny-Model/\n    $ sudo pip3 install -r requirements.txt\n### Demo\n    $ python demo.py\n    Accuracy: 0.98";
    expect(names(guide)).toEqual(["Clone the project", "Install requirements", "Run demo.py"]);
    expect(read(guide)[1].commands).toEqual(["sudo pip3 install -r requirements.txt"]);
    expect(read(guide)[2].commands).toEqual(["python demo.py"]);
  });

  it("clones by itself when the guide does not say to, and tests the exact commit", () => {
    expect(read(block("pip install torch"))[0].commands).toEqual([
      "git clone https://github.com/acme/Tiny-Model Tiny-Model", "cd Tiny-Model", "git checkout -q abc123",
    ]);
  });

  it("uses the guide's own environment, or says that it added one", () => {
    const own = read(block("python -m venv .venv\nsource .venv/bin/activate\npip install torch", "bash"));
    expect(own[1]).toMatchObject({ commands: ["python -m venv .venv", "source .venv/bin/activate"] });
    expect(own[1].note).toBeUndefined();
    expect(read(block("pip install torch"))[1].note).toMatch(/does not mention/);
  });

  it("adds no environment when the guide installs for the whole system, because it would hide the packages", () => {
    expect(names(block("sudo pip3 install numpy\npython3 a.py"))).toEqual(["Clone the project", "Install numpy", "Run a.py"]);
  });

  it("does not mistake sample output for commands", () => {
    expect(names(`${block("pip install torch")}\n${block("ROMEO:\npython is a snake")}\n${block("python train.py")}`).slice(2)).toEqual(["Install torch", "Run train.py"]);
  });

  it("joins continued lines, keeps loops whole and drops comments", () => {
    const steps = read(block("# first\npip install \\\n  torch numpy  # both\nfor i in 1 2; do\n  python run.py $i\ndone", "sh").replace("numpy  # both\n", `numpy\n\`\`\`\n${"```"}sh\n`));
    expect(steps[2].commands).toEqual(["pip install torch numpy"]);
    expect(steps[3].commands).toEqual(["for i in 1 2; do\n  python run.py $i\ndone"]);
  });

  it("moves into a folder as part of the next step", () => {
    expect(read(`## Run\n${block("$ cd examples/a\n$ python3 a.py")}`).at(-1)).toMatchObject({ name: "Run a.py", commands: ["cd examples/a", "python3 a.py"] });
  });

  it("runs a Python example, but not one with blanks to fill in", () => {
    expect(names(block("from tiny import Model\nModel()", "python")).at(-1)).toBe("Run the example code");
    expect(readGuide(block("train(YourDataset())", "python"), "a/b", "c")).toBeNull();
  });

  it("does not use an install that is only mentioned after the first example", () => {
    const guide = `## Start\n${block("import tiny", "python")}\n## Compare\nYou have to \`pip install tiktoken\` to run this.`;
    expect(names(guide)).toEqual(["Clone the project", "Create environment", "Run the example code"]);
  });

  it("never clones a different address or accepts shell code as a folder", () => {
    const [clone] = read(block("git clone https://github.com/x/$(id).git\npip install torch"));
    expect(clone.commands[0]).toBe("git clone https://github.com/acme/Tiny-Model Tiny-Model");
  });

  it("returns null when there is nothing to run", () => {
    expect(readGuide("# Hello\nJust text.", "a/b", "c")).toBeNull();
  });
});

const why = (...lines: string[]) => diagnose(lines.map((text) => ({ level: "output", text })), "3.12");

describe("explaining a failure", () => {
  it.each([
    ["error: externally-managed-environment", "guide", "Ubuntu 24.04 blocks this install command"],
    ["ModuleNotFoundError: No module named 'distutils.core'", "guide", "Python 3.12 no longer includes distutils"],
    ["ModuleNotFoundError: No module named 'setuptools'", "guide", "The guide needs setuptools but never installs it"],
    ["ModuleNotFoundError: No module named 'cv2'", "guide", "The guide never installs opencv-python"],
    ["ERROR: No matching distribution found for torch==1.13.1", "guide", "torch==1.13.1 is not available for Python 3.12"],
    ["AttributeError: module 'numpy' has no attribute 'float'", "guide", "The code does not work with the current NumPy"],
    ["ValueError: setting an array element with a sequence. The requested array has an inhomogeneous shape after 2 dimensions.", "guide", "The code does not work with the current NumPy"],
    ["AssertionError: Torch not compiled with CUDA enabled", "untested", "This step needs a GPU"],
    ["curl: (6) Could not resolve host: huggingface.co", "untested", "Could not reach huggingface.co"],
    ["bash: line 3: conda: command not found", "untested", "This machine does not have conda"],
    ["bash: line 3: ffmpeg: command not found", "guide", "The guide never installs ffmpeg"],
    ["RuntimeError: shapes do not match", "unknown", "This step stopped with an error"],
  ])("%s", (line, kind, title) => {
    expect(why("Some output", line)).toMatchObject({ kind, title, text: line });
  });

  it("blames the network when pip fails only because it had no connection", () => {
    expect(why(
      "HTTPSConnectionPool(host='download.pytorch.org', port=443): Max retries exceeded",
      "ERROR: No matching distribution found for torch",
    ).title).toBe("Could not reach download.pytorch.org");
  });

  it("joins machines with the same problem at the same step", () => {
    const findings: Finding[] = [];
    const d = why("ModuleNotFoundError: No module named 'regex'");
    addFinding(findings, d, "a", "s3");
    addFinding(findings, d, "b", "s3");
    addFinding(findings, d, "c", "s4");
    expect(findings.map((f) => f.machines)).toEqual([["a", "b"], ["c"]]);
  });

  it("marks only real error lines", () => {
    expect(["ERROR: x", "ValueError: x", "fatal: x", "Traceback (most recent call last):"].every(isErrorLine)).toBe(true);
    expect(["Installing error-prone", "0 errors", "Downloading exceptiongroup"].some(isErrorLine)).toBe(false);
  });
});
