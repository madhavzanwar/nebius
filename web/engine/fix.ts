import { posix as path } from "node:path";
import type { LogLine } from "@/lib/run";
import { type Diagnosis, NUMPY_ALIAS, REMOVED_PARTS } from "./diagnose";
import { EMPTY_FOLDER, ENV_TOOL, type GuideStep, guidePython, isRst } from "./guide";
import { choosePython } from "./python";

/** The texts a fix may change: the guide and the dependency lists. Never the project's code. */
export type Files = Record<string, string>;

export interface Picture {
  path: string;
  /** The line of the guide that shows it */
  line: number;
  mime: string;
  base64: string;
}

export interface Project {
  guidePath: string;
  files: Files;
  /** Every path in the repository */
  tree: string[];
  /** Pictures that the guide shows and the repository holds */
  pictures?: Picture[];
  /** Files that show which Python the project is tested with. A fix never changes them. */
  evidence?: Files;
}

export interface Problem {
  diagnosis: Diagnosis;
  step: GuideStep;
  /** The command that failed */
  command: string;
  log: LogLine[];
  /** Pinned versions, as `name==version`, that have no ready-made file for this Python while newer ones do */
  stale?: string[];
  /** Pythons where every step worked */
  worked?: string[];
  /** For packages that are newer here than on a machine where every step worked: the version there */
  workedWith?: Record<string, string>;
}

export interface Fix {
  description: string;
  files: Files;
  /** Set when the change gives the guide another Python */
  python?: string;
}

export const DEPENDENCY_FILE = /^(requirements[\w.-]*\.txt|setup\.py|setup\.cfg|pyproject\.toml)$/;

/** Import name to pip name, for packages that may be installed without asking anyone. */
const KNOWN_PACKAGES: Record<string, string> = {
  cv2: "opencv-python-headless", PIL: "pillow", sklearn: "scikit-learn", skimage: "scikit-image", yaml: "pyyaml", bs4: "beautifulsoup4",
  ...Object.fromEntries(
    ("numpy scipy pandas xgboost lightgbm catboost nltk spacy gensim parameterized torchtext matplotlib seaborn torch torchvision torchaudio tqdm requests six regex tiktoken transformers datasets tensorflow keras " +
      "accelerate diffusers safetensors sentencepiece tokenizers einops wandb tensorboard pytest gym gymnasium h5py numba " +
      "networkx jinja2 click rich packaging protobuf psutil timm omegaconf huggingface_hub setuptools wheel virtualenv uv cython").split(" ").map((n) => [n, n]),
  ),
};
export const isKnownPackage = (name: string) => Object.values(KNOWN_PACKAGES).includes(name.toLowerCase());
/** Names that conda uses for packages that pip knows by another one. Lists made with `conda list` have them. */
const CONDA_NAMES: Record<string, string> = {
  pytorch: "torch", "msgpack-python": "msgpack", "matplotlib-base": "matplotlib", "py-opencv": "opencv-python", pytables: "tables", "py-xgboost": "xgboost",
};
const SYSTEM_PACKAGES: Record<string, string> = {
  ffmpeg: "ffmpeg", cmake: "cmake", sox: "sox", "portaudio.h": "portaudio19-dev", "sndfile.h": "libsndfile1-dev", "ffi.h": "libffi-dev", "zlib.h": "zlib1g-dev", swig: "swig",
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The line of the guide that holds exactly this command, alone or joined to others with &&. */
function findCommand(guide: string, command: string): { index: number; count: number; prefix: string } | null {
  const pattern = new RegExp(`^(\\s*(?:\\$\\s+)?)(?:[^#]*\\s&&\\s+)?${escape(command).replace(/ +/g, "\\s+")}\\s*(?:&&\\s.*|#.*)?$`);
  const lines = guide.split("\n");
  const index = lines.findIndex((line) => pattern.test(line));
  if (index >= 0) return { index, count: 1, prefix: lines[index].match(pattern)![1] };
  // The guide may split it over several lines, each with a \ at the end.
  for (let i = 0; i < lines.length; i++) {
    if (!/\\\s*$/.test(lines[i]) || /\\\s*$/.test(lines[i - 1] ?? "")) continue;
    let end = i;
    while (end < lines.length - 1 && /\\\s*$/.test(lines[end])) end++;
    const whole = lines.slice(i, end + 1).map((l, k) => (k > 0 ? l.trimStart() : l).replace(/\s*\\\s*$/, "")).join(" ");
    if (pattern.test(whole)) return { index: i, count: end - i + 1, prefix: whole.match(pattern)![1] };
  }
  return null;
}

function changeLines(guide: string, command: string, change: (prefix: string, line: string) => string[]): string | null {
  const lines = guide.split("\n");
  // A whole block on one line, such as ```python train.py```
  const alone = lines.findIndex((line) => line.match(/^\s*(```+)([^`]+)\1\s*$/)?.[2].trim() === command);
  if (alone >= 0) {
    const changed = change("", command);
    lines.splice(alone, 1, ...(changed.length === 1 ? [lines[alone].replace(command, () => changed[0])] : ["```bash", ...changed, "```"]));
    return lines.join("\n");
  }
  const at = findCommand(guide, command);
  if (!at) return null;
  lines.splice(at.index, at.count, ...change(at.prefix, lines.slice(at.index, at.index + at.count).join("\n")));
  return lines.join("\n");
}

/** A code block in the markup the guide is written in. */
export const codeBlock = (guide: string, commands: string[]): string[] =>
  isRst(guide)
    ? [".. code-block:: bash", "", ...commands.map((c) => `  ${c}`), ""]
    : ["```bash", ...commands, "```", ""];

/** Puts a new block in front of the block that holds this command or Python example. */
function addBlockBefore(guide: string, command: string, sentence: string, added: string[]): string | null {
  const lines = guide.split("\n");
  const example = command.match(/<<'END_OF_EXAMPLE'\n([\s\S]*)\nEND_OF_EXAMPLE$/)?.[1];
  let index = -1;
  if (example !== undefined) {
    const at = guide.indexOf(`\n${example}\n`);
    if (at >= 0) index = guide.slice(0, at + 1).split("\n").length - 1;
    // The guide may show it as typed at the prompt of Python.
    else index = lines.findIndex((l) => l.trim() === `>>> ${example.split("\n")[0]}`);
  } else index = findCommand(guide, command)?.index ?? -1;
  if (index < 0) return null;
  const indented = isRst(guide) ? /^( {2}|\t)/ : /^( {4}|\t)/;
  while (index > 0 && !/^\s*(```|~~~)/.test(lines[index]) && !(lines[index - 1].trim() === "" && indented.test(lines[index]))) index--;
  if (index === 0 && !/^\s*(```|~~~)/.test(lines[0])) return null;
  // In reStructuredText the block belongs to the paragraph or mark in front of it.
  if (isRst(guide) && /::\s*[\w-]*\s*$/.test(lines[index - 2] ?? "")) for (index -= 2; index > 0 && lines[index - 1].trim(); index--);
  lines.splice(index, 0, sentence, "", ...codeBlock(guide, added));
  return lines.join("\n");
}

/** OpenCV misses these one after another, so they are installed together. libgl1 brings the X11 ones along. */
const OPENCV = "libgl1 libglib2.0-0";
const LIBRARY_PACKAGES: Record<string, string> = {
  libGL: OPENCV, libxcb: OPENCV, "libgthread-2.0": OPENCV, "libglib-2.0": OPENCV,
  libSM: "libsm6", libXext: "libxext6", libXrender: "libxrender1", libsndfile: "libsndfile1", libgomp: "libgomp1",
};

/** Adds an install command where a reader needs it: after the other installs, before the step that fails. */
function addInstall(project: Project, problem: Problem, steps: GuideStep[], make: (pip: string) => string): Files | null {
  const guide = project.files[project.guidePath];
  const installs = steps.filter((s) => s.kind === "setup").flatMap((s) => s.commands).filter((c) => /\binstall\b/.test(c) && !ENV_TOOL.test(c));
  const last = installs.at(-1);
  const pip = last?.match(/^(?:sudo\s+)?(?:python3?\s+-m\s+)?pip3?(?=\s)/)?.[0] ?? "pip";
  const line = make(pip);
  if (installs.includes(line)) return null;
  const text =
    problem.step.kind === "setup"
      ? changeLines(guide, problem.command, (prefix, old) => [prefix + line, old])
      : last
        ? changeLines(guide, last, (prefix, old) => [old, prefix + line])
        : null;
  // "Run `pip install tiny`" in a sentence gets the package next to the first one.
  const more = line.match(/ install ([^-].*)$/)?.[1];
  const inSentence = last && more && / install [^-]/.test(last) && guide.includes(`\`${last}\``) ? guide.replace(`\`${last}\``, () => `\`${last} ${more}\``) : null;
  const result = text ?? inSentence ?? addBlockBefore(guide, problem.command, "Install the packages it needs first:", [line]) ?? addBlockBeforeSentence(guide, problem.command, "Run this first:", [line]);
  return result ? { [project.guidePath]: result } : null;
}

const compare = (a: string, b: string): number => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

/** Applies a change to every file where it makes a difference. */
function changeFiles(files: Files, change: (text: string, path: string) => string): Files | null {
  const changed = Object.entries(files).flatMap(([path, text]) => {
    const next = change(text, path);
    return next === text ? [] : [[path, next] as const];
  });
  return changed.length > 0 ? Object.fromEntries(changed) : null;
}

const isRequirements = (path: string) => /^requirements.*\.txt$/.test(path);
const listed = (files: Files, name: string) =>
  Object.keys(files).filter(isRequirements).find((path) => new RegExp(`^\\s*${escape(name)}\\s*(\\[|[=<>~!;#]|$)`, "im").test(files[path]));

/** The pins in the requirement files that this pip command reads. */
export function pinsOf(command: string, files: Files): { name: string; version: string }[] {
  const lists = /\bpip3? install\b/.test(command) ? Object.keys(files).filter((path) => isRequirements(path) && command.split(/\s+/).includes(path)) : [];
  return lists.flatMap((path) => [...files[path].matchAll(/^([A-Za-z][\w.-]*)[ \t]*==[ \t]*(\d[\w.]*)[ \t]*(?:#.*)?\r?$/gm)].map(([, name, version]) => ({ name, version })));
}

/** Reads the versions out of pip's own list, which it prints when it cannot find the one we ask for. */
export function isStale(version: string, pipOutput: string): boolean {
  const ready = pipOutput.match(/from versions: ([^)]*)/)?.[1].split(/,\s*/).filter((v) => /^\d+(\.\d+)*$/.test(v)) ?? [];
  // A package that never has ready-made files is always built, so an old version of it proves nothing.
  return /^\d+(\.\d+)*$/.test(version) && ready.length > 0 && ready.every((v) => compare(v, version) > 0);
}

/** Keeps a pinned version for every Python where it still works, and allows newer ones from this Python on. */
function loosenPin(files: Files, name: string, version: string, python: string): Files | null {
  const pin = new RegExp(`^(${escape(name)})[ \\t]*==[ \\t]*${escape(version)}(?=[ \\t]*(?:#.*)?\\r?$)`, "gim");
  const split = new RegExp(`^(${escape(name)}==${escape(version)}; python_version < ")([\\d.]+)("\\n${escape(name)}>=${escape(version)}; python_version >= ")[\\d.]+(?=")`, "gim");
  return changeFiles(files, (text, path) =>
    isRequirements(path)
      ? text
          .replace(split, (_, before: string, old: string, middle: string) => {
            const from = compare(old, python) < 0 ? old : python;
            return before + from + middle + from;
          })
          .replace(pin, `$1==${version}; python_version < "${python}"\n$1>=${version}; python_version >= "${python}"`)
      : text,
  );
}

/** The packages in the project's own environment.yml, with the names that pip knows. */
const condaList = ({ evidence = {} }: Project): string[] =>
  Object.entries(evidence)
    .filter(([p]) => /^environment\.ya?ml$/.test(p))
    .flatMap(([, text]) => [...text.matchAll(/^\s*-\s+([A-Za-z][\w.-]*)(?=\s*(?:[=<>~!#]|\r?$))/gm)].map((m) => CONDA_NAMES[m[1].toLowerCase()] ?? m[1]));

const plainName = (name: string) => name.toLowerCase().replaceAll("_", "-");

/** The versions that pip says it installed. A later line about the same package wins. */
export function installedVersions(log: string[]): Map<string, string> {
  const versions = new Map<string, string>();
  for (const line of log)
    for (const word of line.match(/^Successfully installed (.+)/)?.[1].split(/\s+/) ?? []) {
      const [, name, version] = word.match(/^(.+)-(\d[\w.+!]*)$/) ?? [];
      if (name) versions.set(plainName(name), version);
    }
  return versions;
}

/** The packages that are newer here than on a machine where everything worked, with the version from there. */
export function newerThan(here: Map<string, string>, worked: Map<string, string>): Record<string, string> {
  const number = (v: string) => v.match(/^\d+(\.\d+)*/)?.[0] ?? "0";
  return Object.fromEntries([...here].flatMap(([name, version]) => {
    const other = worked.get(name);
    return other && compare(number(version), number(other)) > 0 ? [[name, number(other)]] : [];
  }));
}

/** With `pip install git+https://…` or a published package the lists come from there, so a change to the files here would not be tested. */
const fromAddress = (steps: GuideStep[]) =>
  steps.some((s) => s.commands.some((c) => /\bpip3? install\b.*\bgit\+/.test(c))) || steps[0]?.commands[0] === EMPTY_FOLDER;

/** Limits a package where the project asks for it without a limit of its own. */
function limitPackage(project: Project, problem: Problem, steps: GuideStep[], name: string, limit: string, pythonBelow?: string): Fix | null {
  const title = name === "numpy" ? "NumPy" : name;
  const rule = `${name}<${limit}`;
  const description = pythonBelow
    ? `Limited ${title} to versions before ${limit} on Python ${pythonBelow.replace(/\d+$/, (n) => String(Number(n) - 1))} and older. Newer Python versions have no such ${title}.`
    : `Limited ${title} to versions before ${limit}.`;
  const lists = changeFiles(project.files, (text, path) =>
    isRequirements(path) && !fromAddress(steps)
      ? text.replace(new RegExp(`^${escape(name)}[ \\t]*(?=\\r?$)`, "gim"), pythonBelow ? `${rule}; python_version < "${pythonBelow}"\n${name}; python_version >= "${pythonBelow}"` : rule)
      : text,
  );
  if (lists) return { description, files: lists };
  if (Object.values(project.files).some((text) => text.includes(rule))) return null;
  const quoted = pythonBelow ? `"${rule}; python_version < '${pythonBelow}'"` : `"${rule}"`;
  const files = addInstall(project, problem, steps, (pip) => `${pip} install ${quoted}`);
  return files && { description, files };
}
const limitNumpy = (project: Project, problem: Problem, steps: GuideStep[], limit: string, pythonBelow?: string) =>
  limitPackage(project, problem, steps, "numpy", limit, pythonBelow);

/**
 * An old release can stop building while the project's newest code is fine. When the guide also shows
 * how to clone the project, that way takes the place of downloading and unpacking the release.
 */
function cloneInstead(guide: string, problem: Problem, steps: GuideStep[]): { text: string; release: string } | null {
  const setup = steps.filter((s) => s.kind === "setup").flatMap((s) => s.commands);
  const from = setup.findIndex((c) => /^(wget|curl)\s.*github\.com\/[^/\s]+\/[^/\s]+\/(archive|releases\/download)\//.test(c));
  const to = setup.findIndex((c, i) => i > from && /^cd\s/.test(c));
  const failed = setup.indexOf(problem.command);
  if (from < 0 || to < 0 || failed < to || !setup.slice(from + 1, to).every((c) => /^(unzip|tar)\s/.test(c))) return null;
  const [, repo, path] = setup[from].match(/github\.com\/([^/\s]+\/[^/\s]+)\/(\S+)/)!;

  const lines = guide.split("\n");
  const typed = lines.map((l) => l.replace(/^\s*(\$\s+)?/, "").trimEnd());
  const clone = typed.find((l) => new RegExp(`^git clone https://github\\.com/${escape(repo)}(\\.git)?/?$`, "i").test(l));
  const old = setup.slice(from, to + 1);
  const at = typed.findIndex((_, i) => old.every((c, k) => typed[i + k] === c));
  if (!clone || at < 0) return null;
  const prefix = lines[at].match(/^\s*(\$\s+)?/)![0];
  const folder = clone.replace(/(\.git)?\/?$/, "").split("/").pop();
  lines.splice(at, old.length, prefix + clone, `${prefix}cd ${folder}`);
  return { text: lines.join("\n"), release: path.split("/").pop()!.replace(/\.(zip|tar\.\w+|tgz)$/, "") };
}

/** Puts a block in front of the paragraph that mentions this command, and may change the command there. */
function addBlockBeforeSentence(guide: string, command: string, sentence: string, added: string[], changed = command): string | null {
  const inSentence = `\`${command}\``;
  if (!guide.includes(inSentence)) return null;
  const at = guide.lastIndexOf("\n\n", guide.indexOf(inSentence)) + 2;
  const block = [sentence, "", ...codeBlock(guide, added)].join("\n");
  return `${guide.slice(0, at)}${block}\n${guide.slice(at).replace(inSentence, () => `\`${changed}\``)}`;
}

const ENVIRONMENT = ["python3 -m venv .venv", "source .venv/bin/activate"];

/** These install outside the environment or manage Python on their own. */
const ownPython = (steps: GuideStep[]) => steps.some((s) => s.commands.some((c) => /\bsudo\b.*\bpip3?\b|\s--user\b|^(conda|mamba|poetry|uv)\b/.test(c)));

/** Makes the environment with another Python, and may install something in it before everything else. */
function newEnvironment(project: Project, steps: GuideStep[], version: string, uv: string, first: string[] = []): string | null {
  const commands = steps.flatMap((s) => s.commands);
  const guide = project.files[project.guidePath];
  const folder = `.venv-py${version.replace(".", "")}`;
  const added = [`pip install ${uv}`, `uv venv --seed --python ${version} ${folder}`, `source ${folder}/bin/activate`, ...first];
  // After the guide's own environment, or in front of its first command.
  const activate = commands.findLast((c) => /^(source|\.)\s+\S*\bactivate$/.test(c));
  const next = steps.slice(1).flatMap((s) => (s.name === "Create environment" ? [] : s.commands))[0];
  const sentence = `Create an environment with Python ${version} first:`;
  const all = [...ENVIRONMENT, ...added];
  return (
    (activate && changeLines(guide, activate, (prefix, line) => [line, ...added.map((c) => prefix + c)])) ||
    (next &&
      (changeLines(guide, next, (prefix, line) => [...all.map((c) => prefix + c), line]) ??
        addBlockBeforeSentence(guide, next, sentence, all) ??
        addBlockBefore(guide, next, sentence, all))) ||
    null
  );
}

/** The last Python that has these old versions of TensorFlow. Newer versions of uv no longer bring Python 3.7 along. */
const OLD_TENSORFLOW = {
  "tensorflow-1": { name: "TensorFlow 1", limit: "tensorflow<2", python: "3.7", uv: '"uv<0.7"', pin: /\btensorflow(-gpu)?\s*==\s*1\./ },
  "tensorflow-2.3": { name: "TensorFlow 2.3", limit: "tensorflow<2.4", python: "3.8", uv: "uv", pin: /\btensorflow(-gpu)?\s*==\s*2\.[0-3]\b/ },
};

/** Without a limit, pip would add a protobuf that an old TensorFlow cannot use. */
function useOldTensorflow(project: Project, steps: GuideStep[], rule: keyof typeof OLD_TENSORFLOW): Fix | null {
  if (guidePython(steps) || ownPython(steps)) return null;
  const { name, limit, python, uv, pin } = OLD_TENSORFLOW[rule];
  const pinned = Object.entries(project.files).some(([path, text]) => (isRequirements(path) || path === project.guidePath) && pin.test(text));
  const text = newEnvironment(project, steps, python, uv, [`pip install ${pinned ? "" : `"${limit}" `}"protobuf<3.21"`]);
  return text ? { description: `Created the environment with Python ${python}, which uv installs, and installed ${pinned ? `a protobuf that fits ${name}` : name} there first.`, files: { [project.guidePath]: text }, python } : null;
}

/** Corrects a `cd` into a folder that is in the project only once, but in another place. */
function correctFolder(project: Project, problem: Problem, steps: GuideStep[], wrong: string): Fix | null {
  const folders = [...new Set(project.tree.flatMap((p) => p.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))))];
  const places = folders.filter((f) => f === wrong || f.endsWith(`/${wrong}`));
  const commands = steps.flatMap((s) => s.commands);
  const cloned = commands.findIndex((c) => c.startsWith("git clone "));
  if (places.length !== 1 || cloned < 0) return null;
  // Where the guide is at this point, counted from the project's folder that the first `cd` enters
  let here = "";
  for (const c of commands.slice(cloned + 2, commands.indexOf(problem.command))) {
    const to = c.match(/^cd\s+(\S+)$/)?.[1];
    if (to) here = path.join(here, to);
  }
  if (/^(\/|~|\.\.)|[$]/.test(here)) return null;
  const right = path.relative(path.join("/", here), path.join("/", places[0]));
  const text = right && changeLines(project.files[project.guidePath], problem.command, (_, line) => [line.replace(/\bcd\s+\S+/, `cd ${right}`)]);
  return text ? { description: `Corrected the path of the folder ${wrong} to ${right}.`, files: { [project.guidePath]: text } } : null;
}

/** Makes the environment with another Python. uv brings that Python along, so nothing on the system changes. */
function usePython(project: Project, problem: Problem, steps: GuideStep[]): Fix | null {
  const { rule, subject, python } = problem.diagnosis;
  // For a missing version, pip lists which Python it would need.
  const needs = rule === "no-version" && subject?.includes("==") ? new RegExp(`\\b${escape(subject.split("==")[1])} Requires-Python ([^;]+)`) : null;
  const range = problem.diagnosis.range ?? (needs ? problem.log.map((l) => l.text.match(needs)?.[1]).find(Boolean) : undefined);
  if (!range && rule !== "no-set") return null;
  if (!python || ownPython(steps)) return null;
  const choice = choosePython({ current: python, range, worked: problem.worked ?? [], files: { ...project.files, ...project.evidence } });
  if (!choice) return null;
  const text = newEnvironment(project, steps, choice.version, "uv");
  return text ? { description: `Created the environment with Python ${choice.version}, which uv installs. ${choice.reason}`, files: { [project.guidePath]: text }, python: choice.version } : null;
}

/**
 * Proposes the smallest change to the guide or dependency lists for one problem, or null when
 * fixed rules cannot tell what to change. Another Python is the last resort, because it changes
 * the environment for everyone. Every proposal is tested again before anyone sees it.
 */
export function proposeFix(project: Project, problem: Problem, steps: GuideStep[]): Fix | null {
  return smallFix(project, problem, steps) ?? usePython(project, problem, steps);
}

function smallFix(project: Project, problem: Problem, steps: GuideStep[]): Fix | null {
  const { files, guidePath } = project;
  const { rule, subject } = problem.diagnosis;
  const guide = files[guidePath];
  const inGuide = (text: string | null, description: string): Fix | null =>
    text && text !== guide ? { description, files: { [guidePath]: text } } : null;

  // Where one pin is too old for this Python, its neighbours often are too. One change is enough for all of them.
  if (problem.stale && problem.stale.length > 1 && problem.stale.some((pin) => pin.toLowerCase() === subject?.toLowerCase())) {
    const { python } = problem.diagnosis;
    const loosened = problem.stale.reduce<Files>((now, pin) => ({ ...now, ...loosenPin(now, ...(pin.split("==") as [string, string]), python!) }), files);
    const changed = Object.fromEntries(Object.entries(loosened).filter(([path, text]) => text !== files[path]));
    if (Object.keys(changed).length === 0) return null;
    const pins = problem.stale.map((pin) => pin.replace("==", " "));
    return { description: `Kept ${pins.slice(0, -1).join(", ")} and ${pins.at(-1)} for older Python versions, and allowed newer ones from Python ${python}, which has no ready-made files for them.`, files: changed };
  }

  switch (rule) {
    case "managed-python": {
      const plain = (text: string) => text.replace(/\bsudo\s+(-\S+\s+)*/, "").replace(/\s--user\b/, "");
      const text =
        changeLines(guide, problem.command, (prefix, line) => [...ENVIRONMENT.map((c) => prefix + c), plain(line)]) ??
        addBlockBeforeSentence(guide, problem.command, "Create a virtual environment first:", ENVIRONMENT, plain(problem.command));
      const flag = /\bsudo\b/.test(problem.command) ? "sudo" : /--user\b/.test(problem.command) ? "--user" : null;
      return inGuide(text, `Created a virtual environment first${flag ? `, and removed ${flag} from the install command` : ""}.`);
    }

    case "old-pip": {
      const added = addInstall(project, problem, steps, (pip) => `${pip} install --upgrade pip`);
      return added && { description: "Upgraded pip first. The one in a new environment is too old for these packages.", files: added };
    }

    case "asks-install": {
      // Only extras of something that the guide installs already. Any other name could be harmful.
      const [name, extra] = subject!.split("[");
      const has = steps.some((s) => s.commands.some((c) => /\bpip3? install\b/.test(c) && c.replace(/['"]/g, "").split(/\s+/).some((w) => plainName(w.replace(/[[=<>~!].*/, "")) === plainName(name))));
      if (!(extra && has) && !isKnownPackage(name)) return null;
      // The extras go into the install that the guide has.
      const plain = extra && steps.flatMap((s) => s.commands).find((c) => new RegExp(`^pip3? install (-U )?${escape(name)}$`, "i").test(c));
      if (plain) return inGuide(changeLines(guide, plain, (_, line) => [line.replace(new RegExp(`(install (?:-U )?)${escape(name)}`, "i"), (_m, start: string) => `${start}"${subject}"`)]), `Changed ${plain} to install ${subject}, which the program itself asks for.`);
      const added = addInstall(project, problem, steps, (pip) => `${pip} install ${extra ? `"${subject}"` : name}`);
      return added && { description: `Added pip install ${subject}, which the program itself asks for.`, files: added };
    }

    case "asks-limit": {
      const limit = problem.diagnosis.text.match(new RegExp(`\\bpin ['"\`]?${escape(subject!)}<(\\d[\\d.]*\\d|\\d)`))?.[1];
      return limit ? limitPackage(project, problem, steps, subject!, limit) : null;
    }

    case "removed-part": {
      const { name, limit, pythonBelow } = REMOVED_PARTS[subject!];
      return limitPackage(project, problem, steps, name, limit, pythonBelow);
    }

    case "package-mismatch": {
      // The best evidence for a version is a machine where the same steps worked with it.
      const name = KNOWN_PACKAGES[subject!.split(".")[0]] ?? plainName(subject!.split(".")[0]);
      const version = problem.workedWith?.[name];
      if (!version) return null;
      const [major, minor] = version.split(".").map(Number);
      const limit = `${major}.${(minor ?? 0) + 1}`;
      const reason = `Everything worked on the machine that got ${name} ${version}.`;
      const inList = limitPackage(project, problem, steps, name, limit);
      if (inList && !inList.files[guidePath]) return { ...inList, description: `${inList.description} ${reason}` };
      // Before the other installs, so that pip does not first bring the newest version.
      const first = steps.filter((s) => s.kind === "setup").flatMap((s) => s.commands).find((c) => /\bpip3? install\b/.test(c) && !ENV_TOOL.test(c) && !/ install --upgrade pip$/.test(c));
      const pip = first?.match(/^.*?\bpip3?(?= install\b)/)?.[0];
      const line = `${pip} install "${name}<${limit}"`;
      if (!first || guide.includes(line)) return null;
      return inGuide(changeLines(guide, first, (prefix, old) => [prefix + line, old]), `Installed ${name} before ${limit} first. ${reason}`);
    }

    case "numpy-abi":
      return limitNumpy(project, problem, steps, "2");

    case "protobuf":
      return limitPackage(project, problem, steps, "protobuf", "3.21");

    case "apt-package": {
      // Python 2 packages are gone. The ones for Python 3 have the same names with a 3.
      if (!/\bpython-[\w-]+/.test(problem.command)) return null;
      return inGuide(
        changeLines(guide, problem.command, (_, line) => [line.replace(/\bpython-(?=[a-z])/g, "python3-")]),
        "Replaced the Python 2 system packages with the ones for Python 3.",
      );
    }

    case "old-release": {
      const changed = cloneInstead(guide, problem, steps);
      return changed && inGuide(changed.text, `Replaced the download of release ${changed.release} with the git clone that the guide shows elsewhere. That is the project's newest code, not a release.`);
    }

    case "sklearn-name": {
      const changed = changeFiles(files, (text, path) => {
        if (isRequirements(path)) return text.replace(/^sklearn(?=\s*($|[=<>~!;#]))/gim, "scikit-learn");
        if (path === guidePath) return text.replace(/^(.*\bpip3? install\b.*\s)sklearn(?=\s|$)/gm, "$1scikit-learn");
        return text.replace(/(['"])sklearn(?=['"=<>~!])/g, "$1scikit-learn");
      });
      return changed && { description: `Replaced sklearn with scikit-learn in ${Object.keys(changed).join(" and ")}.`, files: changed };
    }

    case "setuptools": {
      const legacy = problem.command.match(/^(?:sudo\s+)?python3?\s+setup\.py\s+(install|develop)\b.*$/);
      if (legacy) {
        const modern = legacy[1] === "develop" ? "pip install -e ." : "pip install .";
        return inGuide(
          changeLines(guide, problem.command, (prefix) => [prefix + modern]),
          `Replaced ${problem.command} with ${modern}, which brings its own build tools.`,
        );
      }
      const added = addInstall(project, problem, steps, (pip) => `${pip} install "setuptools<81"`);
      return added && { description: "Added a step that installs setuptools.", files: added };
    }

    case "removed-module": {
      // setuptools carries its own copy of distutils. Nothing replaces the other removed modules.
      const added = subject === "distutils" ? addInstall(project, problem, steps, (pip) => `${pip} install setuptools`) : null;
      return added && { description: "Added a step that installs setuptools, which still provides distutils.", files: added };
    }

    case "missing-module": {
      const module = subject!;
      // pip builds a package away from the environment, where it cannot see what the guide installed before.
      const isolated = problem.step.kind === "setup" && /\bpip3? install\b/.test(problem.command) && problem.log.some((l) => /Getting requirements to build|Preparing metadata/.test(l.text));
      const before = steps.slice(0, steps.indexOf(problem.step)).flatMap((s) => s.commands);
      if (isolated && !problem.command.includes("--no-build-isolation") && before.some((c) => new RegExp(`\\bpip3? install\\b.*\\b${escape(KNOWN_PACKAGES[module] ?? module)}\\b`).test(c))) {
        const text = changeLines(guide, problem.command, (prefix, line) => [`${prefix}pip install setuptools wheel`, line.replace(/(\bpip3? install)\b/, "$1 --no-build-isolation")]);
        return inGuide(text, `Let pip build the package inside the environment, where it finds ${module}.`);
      }
      // A folder of the project itself is not something pip can install.
      if (project.tree.some((p) => p === `${module}.py` || p.startsWith(`${module}/`))) return null;
      // The project's own setup file may ask for it, for example only for its tests.
      const named = /^[\w-]+$/.test(module) && ["setup.py", "setup.cfg", "pyproject.toml"].some((f) => new RegExp(`(["'])${escape(module)}(\\[[\\w, -]+\\])?\\s*([=<>~!][^"']*)?\\1\\s*[,\\]]`).test(files[f] ?? ""));
      const name = KNOWN_PACKAGES[module] ?? (named ? module : condaList(project).find((p) => plainName(p) === plainName(module)));
      const list = listed(files, name ?? module);
      const used = steps.flatMap((s) => s.commands).some((c) => list && c.includes(list));
      if (list && !used) {
        const added = addInstall(project, problem, steps, (pip) => `${pip} install -r ${list}`);
        return added && { description: `Added the missing step pip install -r ${list}.`, files: added };
      }
      // Installing whatever PyPI has under an unknown name could install something harmful.
      if (!name) return null;
      const added = addInstall(project, problem, steps, (pip) => `${pip} install ${name}`);
      return added && { description: `Added the missing step pip install ${name}.`, files: added };
    }

    case "tensorflow-1":
    case "tensorflow-2.3":
      if (!guidePython(steps)) return useOldTensorflow(project, steps, rule);
      // With the right Python, the pin may still name a release that was never made for it.
    // falls through
    case "no-version": {
      if (/^(python$|python[=<>])/.test(subject!) || CONDA_NAMES[subject!.split(/[=<>~!\[]/)[0].toLowerCase()]) {
        const changed = changeFiles(files, (text, path) =>
          isRequirements(path)
            ? text
                .replace(/^python[ \t]*[=<>~!][^\n]*\n?/gim, "")
                .replace(/^([\w-]+)(?=[ \t]*([=<>~!;#]|\r?$))/gm, (name) => CONDA_NAMES[name.toLowerCase()] ?? name)
            : text,
        );
        return changed && { description: `Replaced the names that conda uses with the ones that pip knows in ${Object.keys(changed).join(" and ")}.`, files: changed };
      }
      const pin = subject!.match(/^([\w.-]+)==([\d.]+)$/);
      const offered = problem.log.findLast((l) => /from versions: /.test(l.text))?.text.match(/from versions: ([^)]*)/)?.[1];
      if (!pin || !offered) return null;
      const next = offered
        .split(/,\s*/)
        .map((v) => v.replace(/\+.*/, ""))
        .filter((v) => /^\d+(\.\d+)*$/.test(v) && compare(v, pin[2]) > 0)
        .sort(compare)[0];
      if (!next) return null;
      const changed = changeFiles(files, (text) => text.replace(new RegExp(`(?<![\\w.-])${escape(pin[1])}[ \\t]*==[ \\t]*${escape(pin[2])}(?![\\w.])`, "gi"), `${pin[1]}==${next}`));
      return changed && { description: `Changed ${pin[1]} from ${pin[2]} to ${next}, the closest newer version this Python can install.`, files: changed };
    }

    case "old-pin": {
      const [name, known] = subject!.split("==");
      // An import error does not tell the version, but the requirements do.
      const version = known ?? Object.entries(files).filter(([path]) => isRequirements(path)).map(([, text]) => text.match(new RegExp(`^${escape(name)}[ \\t]*==[ \\t]*([\\w.]+)`, "im"))?.[1]).find(Boolean);
      if (!version) return null;
      const { python } = problem.diagnosis;
      const changed = loosenPin(files, name, version, python!);
      return changed && { description: `Kept ${name} ${version} for older Python versions, and allowed newer ones from Python ${python}.`, files: changed };
    }

    case "numpy-removed":
      return NUMPY_ALIAS.test(subject ?? "")
        ? limitNumpy(project, problem, steps, "1.24", "3.12")
        : limitNumpy(project, problem, steps, "2");
    case "numpy-scalar":
      return limitNumpy(project, problem, steps, "2.4");
    case "numpy-ragged":
      return limitNumpy(project, problem, steps, "1.24", "3.12");

    case "keras-3": {
      const both = (pip: string) => `${pip} install tf_keras && export TF_USE_LEGACY_KERAS=1`;
      if (steps.some((s) => s.commands.some((c) => c.includes("TF_USE_LEGACY_KERAS")))) return null;
      const added = addInstall(project, problem, steps, both);
      if (!added) return null;
      // On lines of their own, except inside a sentence
      const text = added[guidePath].replace(/^(\s*(?:\$\s+)?)(\S.* install tf_keras) && (export TF_USE_LEGACY_KERAS=1)$/m, "$1$2\n$1$3");
      return { description: "Added Keras 2, which is the package tf_keras, and told TensorFlow to use it.", files: { [guidePath]: text } };
    }

    case "keras-too-new": {
      const added = addInstall(project, problem, steps, (pip) => `${pip} install "keras<2.4"`);
      return added && { description: "Added a step that limits keras to a version that fits the older TensorFlow.", files: added };
    }

    case "missing-file": {
      const wrong = problem.command.match(/^cd\s+(?:\.\/)?([\w./-]*\w)\/?$/)?.[1];
      if (wrong) return correctFolder(project, problem, steps, wrong);
      // The script is in the project, only in another folder. One place to look leaves no doubt.
      const script = problem.command.match(/^python3?\s+(?:\.\/)?([\w-]+\.py)\b/)?.[1];
      if (!script || !subject!.endsWith(script)) {
        // The guide may name the command that gets the data, but only in a sentence far from this step.
        const mentioned = guide.split("\n").filter((line) => /\bdownload|\bdata ?set ?up|\bget ?data/i.test(line)).flatMap((line) => [...line.matchAll(/`((?:make|bash|sh|python3?) [\w./-]+|\.\/[\w./-]+\.sh)`/g)].map((m) => m[1]));
        const unused = [...new Set(mentioned)].filter((c) => !steps.some((s) => s.commands.includes(c)));
        if (unused.length !== 1) return null;
        return inGuide(addBlockBefore(guide, problem.command, "Download the data first:", unused) ?? addBlockBeforeSentence(guide, problem.command, "Download the data first:", unused), `Added the step ${unused[0]}, which the guide only mentions in a sentence.`);
      }
      const places = project.tree.filter((p) => p.endsWith(`/${script}`));
      if (places.length !== 1 || project.tree.includes(script)) return null;
      const folder = places[0].slice(0, -script.length - 1);
      return inGuide(
        changeLines(guide, problem.command, (prefix, line) => [`${prefix}cd ${folder}`, line]),
        `Added cd ${folder}, the folder that holds ${script}.`,
      );
    }

    case "missing-library": {
      const packages = LIBRARY_PACKAGES[subject!.split(".so")[0]];
      const added = packages ? addInstall(project, problem, steps, () => `sudo apt install -y ${packages}`) : null;
      return added && { description: `Added the missing system packages ${packages}.`, files: added };
    }

    case "missing-program":
    case "missing-header": {
      if (subject === "python" && !steps.some((s) => s.commands.some((c) => /\bactivate\b/.test(c))))
        return inGuide(
          changeLines(guide, problem.command, (_, line) => [line.replace(/\bpython(?=\s)/, "python3")]),
          "Changed python to python3, the name Ubuntu uses.",
        );
      // Python makes environments itself, so nothing has to be installed for that.
      if (subject === "virtualenv")
        return inGuide(
          changeLines(guide, problem.command, (_, line) => [line.replace(/\bvirtualenv(\s+(-p|--python)[=\s]\S+)?(?=\s)/, "python3 -m venv")]),
          "Replaced virtualenv with python3 -m venv, which comes with Python.",
        );
      const system = SYSTEM_PACKAGES[subject!];
      const name = system ?? (rule === "missing-program" ? KNOWN_PACKAGES[subject!] : undefined);
      if (!name) return null;
      const added = addInstall(project, problem, steps, (pip) => (system ? `sudo apt-get install -y ${name}` : `${pip} install ${name}`));
      return added && { description: `Added the missing step that installs ${name}.`, files: added };
    }
  }
  return null;
}
