import type { Step } from "@/lib/run";
import { inputFiles, isTextInput, isPart } from "./example";

/** One command per entry. A Python example from the guide becomes one `python3 -` command. */
export interface GuideStep extends Step {
  kind: "setup" | "run";
  commands: string[];
  /** Shown at the top of the log when we did something the guide does not say */
  note?: string;
  /** What the guide itself says to type on a machine without a GPU, when that differs */
  withoutGpu?: { commands: string[]; note: string };
}

/** Whether a changed guide still runs everything that it ran before. Without its last steps, a broken guide would seem to work. */
export const keepsRuns = (before: GuideStep[], after: GuideStep[]): boolean => {
  const left = after.map((s) => s.name);
  return before.filter((s) => s.kind === "run").every((s) => left.includes(s.name) && left.splice(left.indexOf(s.name), 1).length > 0);
};

/** The steps as a reader with this machine follows them. */
export const forMachine = (steps: GuideStep[], { gpu }: { gpu: string | null }): GuideStep[] =>
  steps.map(({ withoutGpu, ...step }) => (gpu || !withoutGpu ? step : { ...step, ...withoutGpu }));

type Kind = "clone" | "cd" | "env" | "install" | "run";
interface Command {
  text: string;
  kind: Kind;
  /** Mentioned in a sentence, not shown in a code block */
  inline?: boolean;
  /** Follows an "or": another way to do what the commands before it do */
  alternative?: boolean;
  /** An example that uses things it never makes */
  excerpt?: boolean;
  /** Named in the sentence that leads to a block, which needs it */
  leads?: boolean;
  /** What we did with this command that the guide does not say */
  note?: string;
}
interface RunCommand extends Command {
  /** The same command as the guide writes it for a CPU */
  onCpu?: string;
}
interface Section {
  heading: string;
  commands: Command[];
}

const MAX_RUN_COMMANDS = 2;
const SHELL = /^(sh|bash|shell|console|zsh|shell-session|terminal|text)?$/i;
const PYTHON = /^(py|python|python3)$/i;
const PROGRAMS =
  /^(sudo|git|cd|pip3?|python3?|conda|mamba|source|\.|export|mkdir|wget|curl|apt|apt-get|uv|uvx|poetry|make|pytest|tox|bash|sh|torchrun|accelerate|unzip|tar|cp|mv|virtualenv|cmake|rm|chmod|ln|echo|printf|touch|ls|which|pwd|nvcc|nvidia-smi|deactivate|\.\/\S+|[A-Z_]+=\S+)(\s|$)/;
const PLACEHOLDER = /<[^<>|\n]+>|\byour[_\s-]|\bYour[A-Z]|\bYOUR_|[Pp]ath[\/_ ]to|PATH_TO|very_long|\b(data|train|test|input|text|queries)\.txt\b|\bmodel\.bin\b|(^|\s)\.\.\.(\s|$)|(^|\n)\s*\.\.\.,/;
/** A comment such as `# ...` leaves nothing for the reader to fill in. */
const hasBlanks = (text: string) => PLACEHOLDER.test(text.replace("<<'END_OF_EXAMPLE'", "").replace(/(^|\s)#.*$/gm, ""));
/** Getting the data ready comes before the demo and is not one itself. */
const PREPARES = /\b(prepare|preprocess|download|(get|fetch)[-_]?(the[-_]?)?data)[\w-]*\.(py|sh)\b|-m (spacy download|nltk\.downloader)\b/;
/** `download.py 124M` and then `download.py 1558M`: one size of a model is enough. */
const SIZE = /\s\d+(\.\d+)?[MB]$/i;
/** An option that keeps a command off the GPU */
const ON_CPU = /(^|\s)(CUDA_VISIBLE_DEVICES=(-1|""|'')?\s|(--?|\+)?(device|accelerator)[=\s]["']?cpu\b|--(no|disable)[-_](cuda|gpu)\b|--(use[-_])?cpu([-_]only)?(\s|$))/;
/** Package managers of other systems, which guides list next to apt */
const OTHER_SYSTEM = /^\s*(\$\s+)?(sudo\s+)?(brew|pacman|yum|dnf|zypper|apk|choco|scoop|winget|port)\s/;
/** `FLAGS="--size 64"` alone sets a variable for the commands after it. */
const ASSIGNMENT = /^[A-Za-z_]\w*=("[^"]*"|'[^']*'|\S*)$/;
/** `mkdir data/DATASET_NAME`: a word that stands for one of the reader's own */
const FILL_IN = /(?:^|[\s/=])[A-Z]+(?:_[A-Z]+)*_(?:NAME|DIR|PATH|FILE|FOLDER)(?=[\s/]|$)/;
/**
 * Commands that only look at the machine, such as `echo $PATH` or printing the version of PyTorch. They would
 * work without the project, so they are no proof that it works. The test also stays at the commit it cloned.
 */
const ONLY_LOOKS =
  /^(echo|printf|which|ls|pwd|nvcc|nvidia-smi|deactivate)\b(?![^\n]*[|>])|^\S+ (--version|-V)$|^python3? -c (["'])import (torch|tensorflow|tensorflow as tf|jax|sys|numpy)\b(?!.*\bimport\b.*\bimport\b)[^\n]*\2$|^git (checkout|switch|pull|fetch|status|log|config)\b|^pip3? install( --?[a-z-]+)*$|^export \w+ = /;
/** `python main.py --data [your-folder]` or `[--fast]`: how to write the command, not one to type */
const USAGE = /\s\[[A-Za-z-][\w. -]*\](\s|$)/;
/** Variables that are there without anyone setting them */
const SYSTEM_VARIABLE = /^(HOME|PWD|USER|PATH|SHELL|VIRTUAL_ENV|CONDA_\w+|PYTHONPATH|LD_LIBRARY_PATH|CUDA_\w+|TMPDIR|HOSTNAME)$/;
/** Sends something to a web service, which is a way to use that service and not to set up the project. */
const ASKS_SERVER = /^curl\b.*\s(-X\s*(POST|PUT)|--request\s+(POST|PUT)|--data[\w-]*|-d|-F|--form)\s/;
/** Commands that are clear without a prompt or a marked block */
const CLEAR = /^\s*(pip3? install|git clone|conda (env )?(create|activate|install)|(sudo )?apt(-get)? install|source \S*activate|python3? -m (venv|pip|virtualenv)|uv venv|export \w+=|python3? [\w./-]+\.py)\b/;
/** Programs for Windows. The test machines run Ubuntu. */
const WINDOWS = /^\S+\.(exe|bat|cmd|ps1)(\s|$)/i;
const COMPOUND = /^\s*(for|while|if|case)\b|<<-?\s*['"]?\w+/m;

/** The names that a Python example makes at its top level. */
const madeNames = (code: string): string[] =>
  [...code.matchAll(/^(?:(?:from\s+\S+\s+)?import\s+([\w., ]+)|(?:def|class)\s+(\w+)|([\w, ]+?)\s*=(?!=))/gm)].flatMap(([, imported, defined, assigned]) =>
    defined ? [defined] : (imported ?? assigned).split(",").map((n) => n.trim().split(/\s+as\s+/).pop()!.split(".")[0]).filter(Boolean),
  );
const EXAMPLE = /^python3 - <<'END_OF_EXAMPLE'\n([\s\S]*)\nEND_OF_EXAMPLE$/;
/** What someone typed at the `>>>` prompt of Python, without the answers */
const fromSession = (text: string) => text.split(/\r?\n/).flatMap((l) => l.match(/^\s*(?:>>>|\.\.\.)(?: (.*))?$/)?.slice(1).map((c) => c ?? "") ?? []).join("\n");
const exampleCommand = (code: string) => `python3 - <<'END_OF_EXAMPLE'\n${code}\nEND_OF_EXAMPLE`;
/** Stands between examples that only work together */
export const NEXT_EXAMPLE = "\n# The guide's next example:\n";

/** Guides often split one Python session into several blocks. A later block then needs the ones before it. */
function joinExamples(commands: Command[]): Command[] {
  let session = "";
  return commands.map((c) => {
    const code = c.text.match(EXAMPLE)?.[1];
    if (code === undefined) return c;
    const own = madeNames(code);
    const used = new Set(code.replace(/#.*$|(["']).*?\1/gm, "").match(/\b[A-Za-z_]\w*/g));
    if (!madeNames(session).some((name) => used.has(name) && !own.includes(name))) {
      if (isPart(code)) return { ...c, excerpt: true };
      session = code;
      return c;
    }
    if (isPart(session + NEXT_EXAMPLE + code)) return { ...c, excerpt: true };
    session += NEXT_EXAMPLE + code;
    return { ...c, text: exampleCommand(session), note: "This example continues the one before it, so both ran together." };
  });
}

function classify(text: string): Kind {
  const t = text.replace(/^sudo\s+(-\S+\s+)*/, "").replace(/^([A-Z_]+=\S*\s+)+/, "");
  if (/^git clone\b/.test(t)) return "clone";
  if (/^git\b/.test(t) || ENV_TOOL.test(t)) return "install";
  // With -c it only checks the install, and the real example comes after it.
  if (/^uv run\b(?!.*\s-c\s)/.test(t)) return "run";
  if (ASSIGNMENT.test(text)) return "install";
  if (/^cd\b/.test(t)) return "cd";
  if (/^(source|\.)\s|(^|\s)(-m venv|virtualenv|(conda|mamba) (env )?(create|activate)|uv venv)\b/.test(t)) return "env";
  if (/\bpip3? install\b|^(apt|apt-get|conda|mamba|poetry|uv) |\bsetup\.py (install|develop)\b|^(make|cmake|mkdir|wget|curl|unzip|tar|cp|mv|rm|chmod|ln|export|echo|printf|touch)\b/.test(t))
    return "install";
  return "run";
}

/** Installs the tool that makes the environment, so it belongs before the environment and not after it. */
export const ENV_TOOL = /^(~\/uv\/bin\/)?pip3? install ("uv<[\d.]+"|uv|virtualenv)$/;

/** The Python that the guide asks uv for. Null when it uses the one of the machine. */
export const guidePython = (steps: GuideStep[]): string | null =>
  steps.flatMap((s) => s.commands).map((c) => c.match(/\buv venv\b.*\s--python[ =](3\.\d+)/)?.[1]).findLast(Boolean) ?? null;

function shellCommands(text: string): string[] {
  const block = text.split("\n").filter((l) => !OTHER_SYSTEM.test(l)).join("\n");
  let lines = block.replace(/(?<!\s)\s*\\\r?\n\s*/g, " ").split(/\r?\n/);
  const prompted = lines.filter((l) => /^\s*\$\s+\S/.test(l));
  // `$ python` with `>>>` below it is an example, and nothing to run without it.
  const typed = fromSession(block);
  const example = prompted.some((l) => /^\s*\$\s+python3?\s*$/.test(l)) && typed && !hasBlanks(typed) && !isPart(typed) ? [exampleCommand(typed)] : [];
  if (prompted.length > 0) lines = prompted.map((l) => l.replace(/^\s*\$\s+/, "")).filter((l) => !/^python3?\s*$/.test(l));
  // "# or use a container:" starts another way to install.
  const or = lines.findIndex((l) => /^\s*#\s*(or|alternatively)\b/i.test(l));
  const firstWay = or > 0 ? lines.slice(0, or).filter((l) => l.trim() && !/^\s*#/.test(l)) : [];
  if (firstWay.length > 0 && firstWay.every((l) => PROGRAMS.test(l.trim()) && classify(l.trim()) !== "run")) lines = firstWay;
  // "pip install tiny  # latest release, or:" makes the next line another way too.
  lines = lines.filter((l, i) => !(i > 0 && /\S\s+#.*\bor:?\s*$/i.test(lines[i - 1])));
  lines = lines.map((l) => l.trimEnd()).filter((l) => l.trim() && !/^\s*#/.test(l));
  if (lines.length === 0) return example;
  if (prompted.length === 0 && !PROGRAMS.test(lines[0].trim()) && !/^(for|while|if) .*(do|then)$/.test(lines[0].trim())) return [];
  if (COMPOUND.test(lines.join("\n"))) return [lines.join("\n")];
  lines = lines.map((l) => l.trim().replace(/\s+#\s.*$/, ""));
  // Without prompts, a line that is not a command means the block also shows output.
  return prompted.length > 0 || lines.every((l) => PROGRAMS.test(l)) ? [...lines.flatMap(splitChain), ...example] : [];
}

/** `a && b` stops at the first failure, just like two steps do, so each part gets its own result. */
const splitChain = (line: string): string[] => (/['"`(|;]/.test(line) ? [line] : line.split(/\s+&&\s+/));

/** Markdown never ends a paragraph with two colons, and has other marks for its blocks. */
export const isRst = (guide: string): boolean => /^\.\. [\w-]+::/m.test(guide) || (/^[^\n]*\S::[ \t]*\r?\n[ \t]*\r?\n[ \t]+\S/m.test(guide) && !/^```/m.test(guide));

/** Rewrites the parts of reStructuredText that matter here, headings and code blocks, as Markdown. */
function fromRst(text: string): string {
  const out: string[] = [];
  let code: { indent: number } | null = null;
  /** How far the text around a block is indented itself, as in a list */
  let base = 0;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const indent = line.search(/\S/);
    if (code) {
      if (indent < 0) {
        out.push("");
        continue;
      }
      if (code.indent < 0) code.indent = indent;
      if (indent > base && indent >= code.indent) {
        out.push(line.slice(code.indent));
        continue;
      }
      out.push("```");
      code = null;
    }
    const block = line.match(/^\.\. (?:code-block|code|sourcecode)::\s*(\S*)/);
    if (block) {
      out.push(`\`\`\`${block[1]}`);
      code = { indent: -1 };
      base = Math.max(0, indent);
    } else if (/[^:\s]\s*::\s*$/.test(line) && !/^\s*\.\./.test(line) && !lines[i + 1]?.trim()) {
      // "Install it with pip::" and then the commands, further to the right
      out.push(line, "", "```");
      code = { indent: -1 };
      base = Math.max(0, indent);
    } else if (line.trim() && /^([-=~^"*.+#'])\1{2,}\s*$/.test(lines[i + 1] ?? "")) {
      out.push(`# ${line}`);
      i++;
    } else out.push(line);
  }
  if (code) out.push("```");
  return out.join("\n");
}

/** Some guides mark every block as Python, also commands and lists of packages. */
const contentOf = (body: string): string[] => body.split(/\r?\n/).filter((l) => l.trim() && !/^\s*#/.test(l));
const isShell = (body: string) => contentOf(body).length > 0 && contentOf(body).every((l) => /^\s*(\$ )?(sudo|pip3?|python3?|git|cd|conda|apt|apt-get)\s+[^\s=(]/.test(l));
const isRequirements = (body: string) =>
  contentOf(body).every((l) => /^\s*[A-Za-z][\w.-]*(\[[\w,-]+\])?\s*([=<>~!]=?\s*\d[\w.*]*(\s*,\s*[=<>~!]=?\s*\d[\w.*]*)*)?\s*$/.test(l)) && /[=<>~]=\s*\d/.test(body);

/** The first command when the guide installs the published package and the source is not there */
export const EMPTY_FOLDER = "mkdir ~/work";

/** Longer lines are not read, because the patterns need too much time for them. */
export const MAX_LINE = 4000;

function readSections(markdown: string): Section[] {
  const sections: Section[] = [{ heading: "", commands: [] }];
  const current = () => sections[sections.length - 1];
  /** The text just before a block starts with "or" */
  let alternative = false;
  /** The next block belongs to "you can optionally install", even when notes stand in between */
  let optional = false;
  let newParagraph = true;
  /** The installs in the sentence just before a block, as in "Install it with `pip install tiny[api]` and run" */
  let leading: Command[] = [];
  const add = (texts: string[]) => {
    const commands = texts.map((text): Command => ({ text, kind: classify(text), ...((alternative || optional) && { alternative: true }) }));
    if (commands[0]?.kind === "run" && !alternative) for (const c of leading) Object.assign(c, { inline: false, leads: true });
    leading = [];
    current().commands.push(...commands);
  };

  let fence: { marker: string; language: string; lines: string[] } | null = null;
  let indented: string[] = [];
  const endIndented = () => {
    // Indented text is often a list, so only trust it when it shows a prompt.
    const typed = indented.filter((l) => l.trim() && !/^\s*#/.test(l));
    if (typed.some((l) => /^\s*\$\s/.test(l)) || (typed.length > 0 && typed.every((l) => CLEAR.test(l) || /^\s*cd \S+$/.test(l)))) add(shellCommands(indented.join("\n")));
    indented = [];
  };

  const source = (isRst(markdown) ? fromRst(markdown) : markdown)
    // A block written in HTML
    .replace(/<pre[^<>]*>([\s\S]*?)<\/pre>/g, (_, body: string) => `\n\`\`\`\n${body.replace(/<\/?[a-z][^<>\n]*>/gi, "").replace(/^[ \t]*or[ \t]*$/gim, "# or")}\n\`\`\`\n`);
  for (const long of source.split(/\r?\n/)) {
    // Nobody types a line this long. It is data, such as a picture.
    const line = long.length > MAX_LINE ? "" : long;
    if (fence) {
      if (line.trim().startsWith(fence.marker)) {
        const body = fence.lines.join("\n");
        if (SHELL.test(fence.language) || (PYTHON.test(fence.language) && isShell(body))) add(shellCommands(body));
        else if (PYTHON.test(fence.language) && !hasBlanks(body) && !/^>>>/m.test(body) && !isRequirements(body))
          current().commands.push({ text: exampleCommand(body), kind: "run" });
        fence = null;
        alternative = false;
        optional = false;
        newParagraph = true;
      } else fence.lines.push(line);
      continue;
    }
    // A line that is nothing but code, such as ```python train.py```, is a command and not a fence.
    const alone = line.match(/^\s*(```+)([^`]+)\1\s*$/);
    if (alone && PROGRAMS.test(alone[2].trim())) {
      endIndented();
      add(shellCommands(alone[2]));
      continue;
    }
    const open = line.match(/^\s*(```+|~~~+)\s*\{?\.?([\w-]*)[^`]*$/);
    if (open) {
      endIndented();
      fence = { marker: open[1], language: open[2], lines: [] };
      continue;
    }
    if (/^( {4}|\t)/.test(line)) {
      // Inside a list, an "or" between two blocks is indented as well.
      if (/^\s*(or|alternatively)\s*:?\s*$/i.test(line)) alternative = true;
      indented.push(line);
      continue;
    }
    endIndented();
    const heading = line.match(/^#{1,6}\s+(.+)/);
    if (heading) {
      sections.push({ heading: heading[1], commands: [] });
      alternative = false;
      optional = false;
      newParagraph = true;
      continue;
    }
    if (!line.trim()) newParagraph = true;
    else if (newParagraph) {
      leading = [];
      alternative = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?[*_]*(or|alternatively|otherwise|to (update|upgrade))\b/i.test(line);
      newParagraph = false;
    }
    if (/\byou can optionally install\b/i.test(line)) optional = true;
    // "First `pip install pytest`, then:" is part of the guide too.
    for (const [, text] of line.matchAll(/`+((?:sudo )?pip3? install [^`]+)`/g)) {
      const command: Command = { text: text.trim(), kind: "install", inline: true };
      current().commands.push(command);
      if (/`[^`]*\b(run|then)\b[^`]*$/i.test(line)) leading.push(command);
    }
    for (const [, text] of line.matchAll(/`(python3? (?:-m [\w.]+|[\w./-]+\.py)(?: [^`]*)?)`/g))
      current().commands.push({ text: text.trim(), kind: "run", inline: true });
  }
  endIndented();
  // Nobody can tell where `cd PATH_TO_PROJECT` leads, so what follows it cannot be run.
  for (const s of sections) {
    const lost = s.commands.findIndex((c) => c.kind === "cd" && hasBlanks(c.text));
    if (lost >= 0) s.commands = s.commands.slice(0, lost);
  }
  return sections;
}

function nameOf({ text, kind }: Command): string {
  if (kind === "install") {
    if (/\s-r\s/.test(text)) return "Install requirements";
    if (/setup\.py|\s(-e\s+)?\.(\[.*\])?(\s|$)/.test(text)) return "Install the project";
    if (/\bapt(-get)?\b/.test(text)) return /\bupdate\b/.test(text) ? "Update the package list" : "Install system packages";
    if (/^(wget|curl)\b/.test(text)) return "Download files";
    if (/^(unzip|tar)\b/.test(text)) return "Unpack files";
    if (/^(cmake|make)\b/.test(text)) return "Build the project";
    if (/\bgit\+/.test(text)) return `Install ${text.match(/git\+[^\s'"@#]*\/([\w.-]+)/)?.[1].replace(/\.git$/, "") ?? "a project"} from its source`;
    const packages = (text.match(/\b(?:install|uv add)\s+(.*)/)?.[1] ?? "")
      .split(/\s+/)
      .filter((w) => /^['"]?[a-z]/i.test(w))
      .map((w) => w.replace(/['"]|[=<>~!].*/g, ""));
    if (packages.length === 0) return "Install packages";
    return `Install ${packages[0]}${packages.length > 1 ? ` and ${packages.length - 1} more` : ""}`;
  }
  if (text.includes("END_OF_EXAMPLE")) return "Run the example code";
  if (/\bpytest\b|\bunittest\b/.test(text)) return "Run the tests";
  if (kind === "clone") return `Clone ${cloneName(text)}`;
  const script = text.match(/([\w-]+\.(py|sh))\b/)?.[1];
  return `Run ${script ?? text.split(/\s+/).slice(0, / -m /.test(text) ? 3 : 2).join(" ")}`;
}

/** What a command runs, without its options: `python train.py config.py --lr=1` gives `python train.py config.py`. */
const target = (text: string) => text.replace(/^([A-Z_]+=\S*\s+)+/, "").match(/^\S+(\s+-m\s+\S+)?(\s+(?!-|device=)\S+)*/)?.[0] ?? "";

/** Many guides show a command for a GPU first and the same one for a CPU further down. */
function cpuForm({ text }: Command, places: Section[]): string | undefined {
  const wanted = target(text);
  if (ON_CPU.test(text) || !wanted.includes(" ")) return undefined;
  return places.flatMap((s) => s.commands).find((c) => c.kind === "run" && ON_CPU.test(c.text) && target(c.text) === wanted && !hasBlanks(c.text))?.text;
}

/** Options such as `-b main` and `--depth 1` take the word after them, and may stand behind the address too. */
const cloneParts = (command: string) =>
  command.replace(/\s(-b|-j|-o|--(?:branch|depth|jobs|origin))\s+(?!-)\S+/g, "").match(/^git clone\s+(?:-\S+\s+)*(\S+)(?:\s+(?!-)([\w.-]+))?/) ?? [];
/** The name of the repository that `git clone` copies. */
const cloneName = (command: string) => cloneParts(command)[1]?.replace(/\/+$/, "").split("/").pop()?.replace(/\.git$/, "") ?? "";

/** The folder `git clone` would create, as the guide's own `cd` expects it. */
function cloneFolder(command: string | undefined, repo: string): string {
  const name = command ? (cloneParts(command)[2] ?? cloneName(command)) : "";
  return /^\w[\w.-]*$/.test(name) ? name : repo.split("/")[1];
}

const cdName = (c: Command) => c.text.replace(/^cd\s+(\.\/)?|\/+$/g, "");
const plainName = (name: string) => name.toLowerCase().replace(/[-_.]/g, "");
/** The packages, such as `tiny` or `tiny[plot]`, that a pip command installs by name. */
const pipPackages = (command: string) =>
  (command.match(/\b(?:pip3? install|uv add)\s+(.*)/)?.[1] ?? "").replace(/['"]/g, "").split(/\s+/).filter((w) => /^[a-z]/i.test(w) && !/\.txt$/.test(w));
const fromSource = (command: string) => /\bpip3? install\b.*\s\.(\[.*\])?(\s|$)|\bsetup\.py\b/.test(command);

/** The name the project has on PyPI, which is not always the name of its repository. */
export function packageName(files: Record<string, string>): string | undefined {
  const project = (files["pyproject.toml"] ?? "").match(/^\[project\]([\s\S]*?)(?=^\[|(?![\s\S]))/m)?.[1];
  return project?.match(/^name\s*=\s*["']([\w.-]+)["']/m)?.[1] ?? files["setup.py"]?.match(/\bname\s*=\s*["']([\w.-]+)["']/)?.[1];
}

/** The guide shows how to get uv itself. */
const readsOwnUv = (sections: Section[]) => sections.some((s) => s.commands.some((c) => /astral\.sh\/uv|\bpip3? install (-U |--upgrade )?["']?uv\b/.test(c.text)));

/** `pip install tiny` and later `pip install tiny[plot]` or the same line again: only the first one is needed. */
function withoutExtras(setup: Command[]): Command[] {
  const kept: Command[] = [];
  const extras: string[] = [];
  const have = new Set<string>();
  for (const c of setup) {
    const packages = pipPackages(c.text);
    if (!c.leads && packages.length > 0 && !/\s-/.test(c.text.split("install")[1]) && packages.every((p) => have.has(plainName(p.replace(/\[.*/, ""))) && !/[=<>~!]/.test(p))) {
      extras.push(...packages.filter((p) => p.includes("[")));
      continue;
    }
    packages.forEach((p) => have.add(plainName(p.replace(/\[.*|[=<>~!].*/g, ""))));
    kept.push(c);
  }
  const at = kept.findIndex((c) => extras.length > 0 && pipPackages(c.text).length > 0);
  if (at >= 0) kept[at] = { ...kept[at], note: `The guide also lists optional extras, which were not tested: ${extras.join(", ")}.` };
  return kept;
}

/**
 * Reads a guide with fixed rules: the first section that installs something, then the first
 * commands that run something. Returns null when the guide has no command to run at all.
 */
export function readGuide(markdown: string, repo: string, commit: string, pypiName?: string): GuideStep[] | null {
  const sections = readSections(markdown);
  // `export DATA=/path/to/data` is for the reader to fill in, and so is every command that uses $DATA.
  const open = sections.flatMap((s) => s.commands).flatMap((c) => (hasBlanks(c.text) ? (c.text.match(/^(?:export\s+)?([A-Za-z_]\w*)=/)?.[1] ?? []) : []));
  const set = new Set(sections.flatMap((s) => s.commands).flatMap((c) => [...c.text.matchAll(/(?:^|[\s;(])([A-Za-z_]\w*)=/g)].map((m) => m[1])));
  // The same goes for a variable that the guide never sets.
  const usesOpen = (text: string) =>
    !COMPOUND.test(text) && [...text.matchAll(/\$\{?([A-Z][A-Z0-9_]+)\b/g)].some(([, name]) => open.includes(name) || !(set.has(name) || SYSTEM_VARIABLE.test(name)));
  const usable = (c: Command) => c.kind === "clone" || !(hasBlanks(c.text) || FILL_IN.test(c.text.split("\n")[0]) || usesOpen(c.text) || ASKS_SERVER.test(c.text) || WINDOWS.test(c.text) || (!EXAMPLE.test(c.text) && (ONLY_LOOKS.test(c.text) || USAGE.test(c.text))));
  // A command in the middle of a sentence only counts when the guide has no block that runs something.
  const inBlocks = sections.some((s) => joinExamples(s.commands).some((c) => c.kind === "run" && !c.inline && !c.excerpt && usable(c) && !PREPARES.test(c.text)));
  if (inBlocks) for (const s of sections) s.commands = s.commands.filter((c) => c.kind !== "run" || !c.inline);

  const runsIn = (s: Section) => joinExamples(s.commands).filter((c) => c.kind === "run" && !c.excerpt && usable(c));
  const runIndex = sections.findIndex((s) => runsIn(s).length > 0);
  const runSection: Section | undefined = sections[runIndex];
  // "0) Download the data", "1) Prepare it" and "2) Train" are often sections of their own.
  const later: Section[] = [];
  for (let i = runIndex + 1; runSection && i < sections.length && [runSection, ...later].every((s) => runsIn(s).every((c) => PREPARES.test(c.text))); i++)
    if (runsIn(sections[i]).length > 0) later.push(sections[i]);
  // An install mentioned in passing after the first example comes too late for someone reading in order.
  const installs = (s: Section, i: number) => s.commands.some((c) => c.kind === "install" && usable(c) && (!(c.inline || c.leads) || runIndex < 0 || i <= runIndex));
  const ownNames = [repo.split("/")[1], pypiName ?? ""].map(plainName).filter(Boolean);
  // Once the project is installed, its published package or its copy from GitHub is another way to get it.
  const installsOwn = (c: Command) => pipPackages(c.text).some((p) => ownNames.includes(plainName(p.replace(/[=<>~![].*/, ""))));
  const fromGitHub = (c: Command) => ownNames.includes(plainName(c.text.match(/\bpip3? install\b.*?(?:git\+[^\s'"@#]*\/|https:\/\/github\.com\/[^\s/]+\/)([\w.-]+)(?=\/archive\/|[^/]*$)/)?.[1].replace(/\.git$/, "") ?? ""));
  const isInstall = (s: Section, i: number) => s.commands.some((c) => c.kind === "clone") || installs(s, i);
  let installIndex = sections.findIndex(isInstall);
  let installSection: Section | undefined = sections[installIndex];
  // The first install may be only a note about a driver. The section that installs the project itself is the one to follow.
  const forProject = (c: Command) => c.kind === "clone" || installsOwn(c) || fromGitHub(c) || fromSource(c.text) || /\s-r\s/.test(c.text);
  const isPackage = (c: Command) => /\b(pip3?|apt(-get)?) (install|update)\b/.test(c.text);
  if (installSection && !installSection.commands.some(forProject) && installSection.commands.every((c) => c.kind !== "install" || isPackage(c) || /^(conda|mamba)\b/.test(c.text) || /^export\b/.test(c.text))) {
    const main = sections.findIndex((s, i) => i > installIndex && (runIndex < 0 || i < runIndex) && s.commands.some((c) => !c.inline && c.kind === "install" && forProject(c)));
    if (main > 0) {
      const before = sections.slice(installIndex, main).filter((s) => !/gpu|cuda|docker|other|option|windows|mac|conda/i.test(s.heading)).flatMap((s) => s.commands.filter((c) => (isPackage(c) || c.kind === "env") && !c.inline && !c.alternative && !/nvidia|cuda|\bcu\d{2}/i.test(c.text)));
      installSection = before.length === 0 ? sections[main] : { ...sections[main], commands: [...before, ...sections[main].commands] };
      installIndex = main;
    }
  }
  // "1. Clone" and "2. Install" can be sections of their own too.
  if (installSection && installIndex !== runIndex && !installs(installSection, installIndex)) {
    const next = sections.findIndex((s, i) => i > installIndex && installs(s, i));
    if (next > 0 && next < runIndex) installSection = { ...installSection, commands: [...installSection.commands, ...sections[next].commands] };
  }
  // A guide may install something first and clone the project only next to its first command.
  const clones = [installSection, runSection].flatMap((s) => s?.commands ?? []).filter((c) => c.kind === "clone");
  const projectName = plainName(repo.split("/")[1]);
  const ownClone = clones.find((c) => plainName(cloneName(c.text)) === projectName) ?? clones[0];
  const folder = cloneFolder(ownClone?.text, repo);
  const isOwnClone = (c: Command) => c.kind === "clone" && [plainName(cloneName(ownClone.text)), projectName].includes(plainName(cloneName(c.text)));
  /** Some projects hold a folder with their own name in other letters, such as OpenKE/openke. */
  const entered = clones.length > 0 && [installSection, runSection].flatMap((s) => s?.commands ?? []).some((c) => c.kind === "cd" && cdName(c) === folder);
  const isFolder = (c: Command) => c.kind === "cd" && (cdName(c) === folder || (!entered && cdName(c).toLowerCase() === folder.toLowerCase()));
  /** The project is cloned in the first step already, so the `cd` that belongs to a clone further down would look for a folder inside it. */
  const entersClone = (c: Command, i: number, all: Command[]) =>
    isFolder(c) && all.slice(0, i).some(isOwnClone);
  const stays = (c: Command) => !isOwnClone(c) && !(c.kind === "clone" && hasBlanks(c.text));

  let clone = installSection?.commands.find(isOwnClone);
  let setup = (installSection?.commands ?? []).filter((c) => c.kind !== "run" && stays(c) && usable(c));
  // "or `pip install x`" next to a full block is another way, not one more step.
  if (setup.some((c) => c.kind === "install" && !c.inline && !ENV_TOOL.test(c.text) && !/ (--upgrade|-U) pip$/.test(c.text))) setup = setup.filter((c) => !c.inline);
  if (setup.some((c) => /\bpip3? install\b/.test(c.text))) setup = setup.filter((c) => !/^(conda|mamba)\b/.test(c.text));
  if (setup.some((c) => /\bpip3? install\b/.test(c.text) && installsOwn(c))) setup = setup.filter((c) => !/^(poetry|uv) add\b/.test(c.text));

  const isFirstWay = (c: Command, i: number, all: Command[]) =>
    all.findIndex((o) => o.text === c.text) === i &&
    !(c.alternative && all.slice(0, i).some((o) => !o.alternative && ["install", "clone"].includes(o.kind) && !/^(conda|mamba)\b/.test(o.text)));
  setup = withoutExtras(setup.filter(isFirstWay));
  setup = setup.filter((c, i, all) => c.leads || !((fromGitHub(c) || installsOwn(c)) && all.slice(0, i).some((o) => fromSource(o.text) || installsOwn(o) || fromGitHub(o))));

  const run: RunCommand[] = [];
  let runs = 0;
  const together = installIndex === runIndex;
  const firstRun = (installSection?.commands ?? []).findIndex((c) => c.kind === "run");
  // In a block that installs and runs, `cd ..` after the first run belongs there and not before it.
  const moves = (c: Command) => together && firstRun >= 0 && installSection!.commands.indexOf(c) > firstRun && (c.kind === "cd" || /^(cp|mv|ln|export)\b/.test(c.text));
  setup = setup.filter((c) => !moves(c));
  const toRun = (runSection?.commands ?? []).filter((c, i, all) => usable(c) && stays(c) && (together ? c.kind === "run" || (moves(c) && !entersClone(c, i, all)) : !entersClone(c, i, all) && (c.kind === "run" || isFirstWay(c, i, all))));
  for (const s of later) toRun.push(...s.commands.filter((c) => usable(c) && stays(c) && c.kind !== "clone"));
  for (const command of joinExamples(toRun)) {
    if (runs === MAX_RUN_COMMANDS) break;
    if (command.excerpt) continue;
    if (SIZE.test(command.text) && PREPARES.test(command.text) && run.some((c) => c.text.replace(SIZE, "") === command.text.replace(SIZE, ""))) continue;
    // Already there, as the CPU form of an earlier command.
    if (run.some((c) => c.onCpu === command.text)) continue;
    run.push(command.kind === "run" ? { ...command, onCpu: cpuForm(command, [runSection!, ...sections]) } : command);
    if (command.kind === "run" && !PREPARES.test(command.text)) runs++;
  }
  // Making an environment or setting a variable is only the way to something, and here nothing comes after it.
  if ([...setup, ...run].every((c) => ["cd", "env"].includes(c.kind) || /^export\b/.test(c.text) || ASSIGNMENT.test(c.text))) return null;

  // Someone who installs the published package never has the source. Its folder would even hide the package.
  const own = (installSection?.commands ?? []).find((c) => setup.some((s) => s.text === c.text) && installsOwn(c));
  const order = (c: Command) => installSection!.commands.indexOf(c);
  /** After the package, some guides show how to install from the source, which has its own list of requirements. */
  const source = own ? installSection!.commands.findIndex((c, i) => i > order(own) && (isOwnClone(c) || (/^(wget|curl)\b/.test(c.text) && ownNames.some((n) => c.text.split("/").map(plainName).includes(n))))) : -1;
  const ofSource = (c: Command) => source >= 0 && order(c) > source && /\s-r\s/.test(c.text);
  const published =
    own !== undefined &&
    (!clone || order(own) < order(clone)) &&
    run.every((c) => EXAMPLE.test(c.text) || (c.kind === "install" && /^pip3? install [^-]/.test(c.text) && !fromSource(c.text))) &&
    !setup.some((c) => (/\s-r\s/.test(c.text) && !ofSource(c)) || (fromSource(c.text) && order(c) < order(own)));
  if (published) {
    // What follows about the source is the other way to install.
    clone = undefined;
    setup = setup.filter((c) => !fromSource(c.text) && !ofSource(c) && !/^(cd|wget|curl|unzip|tar|rm|make|cmake)\b/.test(c.text));
  }

  // Only the `cd` into the project itself belongs to cloning it.
  const entersFolder = setup.findIndex(isFolder);
  const cd = entersFolder >= 0 ? setup.splice(entersFolder, 1)[0].text : `cd ${folder}`;
  const steps: Omit<GuideStep, "id">[] = [
    published
      ? {
          name: "Start in an empty folder",
          kind: "setup",
          commands: [EMPTY_FOLDER, "cd ~/work"],
          note: "The guide installs the published package, so the source is not needed.",
        }
      : {
          name: "Clone the project",
          kind: "setup",
          commands: [`git clone https://github.com/${repo} ${folder}`, cd, `git checkout -q ${commit}`],
        },
  ];

  const belongsToEnv = (c: Command) => c.kind === "env" || ENV_TOOL.test(c.text);
  // The guide may make its environment in the section that also runs the project.
  if (!setup.some((c) => c.kind === "env") && run.some((c) => c.kind === "env")) {
    setup.push(...run.filter(belongsToEnv));
    run.splice(0, run.length, ...run.filter((c) => !belongsToEnv(c)));
  }
  const env = setup.some((c) => c.kind === "env") ? setup.filter(belongsToEnv).map((c) => c.text) : [];
  if (env.length > 0) steps.push({ name: "Create environment", kind: "setup", commands: env });
  // `sudo pip` and `pip --user` install outside environments, so an extra one would hide or refuse them.
  else if (!setup.some((c) => /\bsudo\b.*\bpip3?\b|\bpip3? install\b.*\s--user\b/.test(c.text)))
    steps.push({
      name: "Create environment",
      kind: "setup",
      commands: ["python3 -m venv ~/venv", "source ~/venv/bin/activate"],
      note: "The guide does not mention an environment, so a clean one was added.",
    });

  // Guides that use uv expect it to be there, just as others expect Python. It gets a place of its own,
  // because uv takes everything out of an environment that the project does not list.
  const all = [...setup, ...run].map((c) => c.text);
  if (all.some((c) => /^uvx?\s/.test(c)) && !readsOwnUv(sections)) {
    const isolated = env.length === 0 && all.some((c) => EXAMPLE.test(c) || /^python3?\s/.test(c));
    steps.push({
      name: "Install uv",
      kind: "setup",
      commands: [
        "python3 -m venv ~/uv",
        "~/uv/bin/pip install uv",
        'export PATH="$PATH:$HOME/uv/bin"',
        ...(isolated ? ['export UV_PROJECT_ENVIRONMENT="$VIRTUAL_ENV"'] : []),
        ...(published && all.some((c) => /^uv add\s/.test(c)) ? ["uv init --bare --name work"] : []),
      ],
      note: "The guide expects uv to be there already, so it was installed for this test.",
    });
  }

  // A command that only moves around or sets a variable belongs to the step after it.
  let pending: string[] = [];
  for (const command of [...setup.filter((c) => (env.length > 0 ? !belongsToEnv(c) : true)), ...run] as RunCommand[]) {
    const { onCpu } = command;
    const withoutGpu = onCpu && {
      commands: [...pending, onCpu],
      note: `This machine has no GPU, so this is the command that the guide gives for a CPU. With a GPU it is: ${command.text}`,
    };
    pending.push(command.text);
    if (command.kind === "cd" || /^(export|mkdir)\b/.test(command.text) || ASSIGNMENT.test(command.text)) continue;
    steps.push({ name: nameOf(command), kind: command.kind === "run" ? "run" : "setup", commands: pending, ...(command.note && { note: command.note }), ...(withoutGpu && { withoutGpu }) });
    pending = [];
  }
  return steps.map((step, i) => ({ id: `s${i + 1}`, ...step }));
}

/**
 * An example that opens `cat.jpg` means a picture of the project when it has one. The reader has to fetch it.
 * Any other file has to be the reader's own, so nobody can run that example as it is.
 */
export function withFiles(steps: GuideStep[] | null, repo: string, commit: string, tree: string[]): GuideStep[] | null {
  if (!steps) return null;
  const cloned = steps[0].commands[0].startsWith("git clone");
  // A file that another command of the guide names may come from there.
  const elsewhere = steps.flatMap((s) => s.commands).filter((c) => !EXAMPLE.test(c)).join("\n");
  const kept = steps.flatMap((step) => {
    const code = step.commands.at(-1)!.match(EXAMPLE)?.[1];
    const files = code ? inputFiles(code).filter((f) => !elsewhere.includes(f.split("/").pop()!) && !(cloned && tree.includes(f.replace(/^\.\//, ""))) && (!isTextInput(f) || tree.some((t) => t.split("/").pop() === f.split("/").pop()))) : [];
    if (files.length === 0) return [step];
    const found = files.map((f) => tree.filter((t) => t.split("/").pop() === f.split("/").pop()).sort((a, b) => a.split("/").length - b.split("/").length || a.length - b.length)[0]);
    if (found.some((f) => !f || !/^[\w./-]+$/.test(f))) return [];
    const get = files.map((f, i) => `${f.includes("/") ? `mkdir -p ${f.slice(0, f.lastIndexOf("/"))} && ` : ""}${cloned ? `cp ${found[i]} ${f}` : `curl -sSfL -o ${f} https://raw.githubusercontent.com/${repo}/${commit}/${found[i]}`}`);
    const note = `The guide does not say where to get ${files.join(" and ")}. We took ${found.join(" and ")} from the project.`;
    return [{ ...step, commands: [...get, ...step.commands], note: step.note ? `${step.note} ${note}` : note }];
  });
  return kept.map((step, i) => ({ ...step, id: `s${i + 1}` }));
}

/**
 * Some guides only install and never run anything. An install that works does not show that the project
 * works, so its own package is then imported too. Nothing is added when it is not clear which one that is.
 */
export function withImport(steps: GuideStep[] | null, repo: string, tree: string[], pypiName?: string): GuideStep[] | null {
  if (!steps || steps.some((s) => s.kind === "run") || steps.slice(1).some((s) => s.commands.some((c) => /^cd\s/.test(c)))) return steps;
  const packages = tree.flatMap((path) => path.match(/^(?:src\/)?([A-Za-z_]\w*)\/__init__\.py$/)?.[1] ?? []).filter((name) => !/^(tests?|docs?|examples?|scripts|tools|benchmarks?)$/i.test(name));
  const own = [repo.split("/")[1], pypiName ?? ""].map(plainName);
  const name = packages.find((p) => own.includes(plainName(p))) ?? (packages.length === 1 ? packages[0] : undefined);
  if (!name) return steps;
  const note = `The guide has no example that can be run as it is. This step is ours: it checks that ${name} can be used after the install.`;
  return [...steps, { id: `s${steps.length + 1}`, name: `Import ${name}`, kind: "run", commands: [`python3 -c "import ${name}"`], note }];
}
