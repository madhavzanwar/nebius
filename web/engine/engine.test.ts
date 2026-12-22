import { describe, expect, it } from "vitest";
import { diagnose, isErrorLine } from "./diagnose";
import { Findings } from "./findings";
import { type Project, proposeFix } from "./fix";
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

  it("marks only real error lines", () => {
    expect(["ERROR: x", "ValueError: x", "fatal: x", "Traceback (most recent call last):"].every(isErrorLine)).toBe(true);
    expect(["Installing error-prone", "0 errors", "Downloading exceptiongroup"].some(isErrorLine)).toBe(false);
  });
});

/** Fails at the command that contains `failing`, applies the fix, and reads the changed guide again. */
function fix(guide: string, failing: string, error: string, files: Record<string, string> = {}, tree: string[] = []) {
  const project: Project = { guidePath: "README.md", files: { "README.md": guide, ...files }, tree };
  const steps = read(guide);
  const step = steps.find((s) => s.commands.some((c) => c.includes(failing)))!;
  const log = error.split("\n").map((text) => ({ level: "output" as const, text }));
  const problem = { diagnosis: diagnose(log, "3.12"), step, command: step.commands.find((c) => c.includes(failing))!, log };
  const result = proposeFix(project, problem, steps);
  if (!result) return null;
  const after = { ...project.files, ...result.files };
  return { ...result, after, commands: read(after["README.md"]).slice(1).flatMap((s) => s.commands) };
}

describe("fixing a guide", () => {
  it("replaces sudo pip with an environment, in the guide's own style", () => {
    const guide = "## Install\n    $ cd Tiny-Model\n    $ sudo pip3 install -r requirements.txt\n    $ python3 a.py";
    const fixed = fix(guide, "sudo", "error: externally-managed-environment")!;
    expect(fixed.commands).toEqual(["python3 -m venv .venv", "source .venv/bin/activate", "pip3 install -r requirements.txt", "python3 a.py"]);
    expect(fixed.after["README.md"]).toContain("    $ source .venv/bin/activate\n    $ pip3 install");
  });

  it("renames sklearn only where it is a dependency", () => {
    const fixed = fix(block("pip install -r requirements.txt"), "pip", "The 'sklearn' PyPI package is deprecated", {
      "requirements.txt": "numpy\nsklearn\nsklearn-extra\n",
      "setup.py": "import sklearn\nsetup(install_requires=['sklearn>=0.2'])",
    })!;
    expect(fixed.after["requirements.txt"]).toBe("numpy\nscikit-learn\nsklearn-extra\n");
    expect(fixed.after["setup.py"]).toBe("import sklearn\nsetup(install_requires=['scikit-learn>=0.2'])");
  });

  it("modernises setup.py install", () => {
    expect(fix("    $ python setup.py install", "setup.py", "ModuleNotFoundError: No module named 'setuptools'")!.commands).toContain("pip install .");
  });

  it("adds a missing package after the other installs", () => {
    const guide = `${block("git clone https://github.com/acme/Tiny-Model\ncd Tiny-Model\npip install -e .")}\n${block("import tiny", "python")}`;
    expect(fix(guide, "import tiny", "ModuleNotFoundError: No module named 'numpy'")!.after["README.md"]).toContain("pip install -e .\npip install numpy\n```");
  });

  it("uses the project's own list when the guide forgot it, and adds a block before the example", () => {
    const fixed = fix(`## Start\nTry it:\n\n${block("import tiny", "python")}`, "import tiny", "ModuleNotFoundError: No module named 'regex'", { "requirements.txt": "regex\ntiktoken" })!;
    expect(fixed.commands.slice(2)).toEqual(["pip install -r requirements.txt", "python - <<'END_OF_EXAMPLE'\nimport tiny\nEND_OF_EXAMPLE"]);
  });

  it("never installs an unknown name or the project's own folder from PyPI", () => {
    expect(fix(block("python3 a.py"), "a.py", "ModuleNotFoundError: No module named 'some_helper'")).toBeNull();
    expect(fix(block("python3 a.py"), "a.py", "ModuleNotFoundError: No module named 'timm'", {}, ["timm/__init__.py"])).toBeNull();
  });

  it("moves a pin to the closest newer version that exists", () => {
    const fixed = fix(block("pip install torch==1.13.1 torchvision==1.13.1"), "torch", "ERROR: Could not find a version that satisfies the requirement torch==1.13.1 (from versions: 2.10.0, 2.2.0+cpu, 2.2.0rc1, 1.9.0)\nERROR: No matching distribution found for torch==1.13.1")!;
    expect(fixed.commands.at(-1)).toBe("pip install torch==2.2.0 torchvision==1.13.1");
  });

  it("limits NumPy only where that version exists", () => {
    const ragged = "ValueError: setting an array element with a sequence. The requested array has an inhomogeneous shape after 1 dimensions.";
    expect(fix(block("python3 a.py"), "a.py", ragged, { "requirements.txt": "scipy\nnumpy\n" })!.after["requirements.txt"]).toBe(
      'scipy\nnumpy<1.24; python_version < "3.12"\nnumpy; python_version >= "3.12"\n',
    );
  });

  it("leaves an unknown error alone", () => {
    expect(fix(block("python3 a.py"), "a.py", "RuntimeError: shapes do not match")).toBeNull();
  });
});

describe("reporting problems over several attempts", () => {
  const seen = (title: string, machine: string, step = "Install") => ({
    diagnosis: { kind: "guide" as const, rule: "other" as const, title, cause: "", fix: "Try this.", text: "" },
    step: { id: "s1", name: step, kind: "setup" as const, commands: [] },
    command: "", log: [], machine,
  });

  it("joins machines, and calls a problem fixed only when it is gone from the recommended attempt", () => {
    const f = new Findings();
    [seen("A", "m1"), seen("A", "m2"), seen("B", "m1", "Run")].forEach((p) => f.add(0, p));
    expect(f.unique([seen("A", "m1"), seen("A", "m2")])).toHaveLength(1);
    f.applied(0, seen("A", "m1"), "Did A.");
    f.applied(0, seen("B", "m1", "Run"), "Did B.");
    f.add(1, seen("B", "m1", "Run"));
    f.add(2, seen("C", "m1"));
    expect(f.report(1).map((x) => [x.title, x.machines, x.outcome, x.fix])).toEqual([
      ["A", ["m1", "m2"], "fixed", "Did A."],
      ["B", ["m1"], "open", "Try this."],
    ]);
    expect(f.report(0).every((x) => x.outcome === "open")).toBe(true);
  });

  it("says where a problem remains when a fix helped only some machines", () => {
    const f = new Findings();
    [seen("A", "m1"), seen("A", "m2")].forEach((p) => f.add(0, p));
    f.applied(0, seen("A", "m1"), "Did A.");
    f.add(1, seen("A", "m2"));
    expect(f.report(1)[0]).toMatchObject({ outcome: "partly", stillOn: ["m2"], fix: "Did A." });
  });
});
