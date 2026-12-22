import type { Step } from "@/lib/run";

/** One command per entry. A Python example from the guide becomes one `python3 -` command. */
export interface GuideStep extends Step {
  kind: "setup" | "run";
  commands: string[];
  /** Shown at the top of the log when we did something the guide does not say */
  note?: string;
  /** What the guide itself says to type on a machine without a GPU, when that differs */
  withoutGpu?: { commands: string[]; note: string };
}

/** The steps as a reader with this machine follows them. */
export const forMachine = (steps: GuideStep[], { gpu }: { gpu: string | null }): GuideStep[] =>
  steps.map(({ withoutGpu, ...step }) => (gpu || !withoutGpu ? step : { ...step, ...withoutGpu }));

type Kind = "clone" | "cd" | "env" | "install" | "run";
interface Command {
  text: string;
  kind: Kind;
  /** Mentioned in a sentence, not shown in a code block */
  inline?: boolean;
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
  /^(sudo|git|cd|pip3?|python3?|conda|mamba|source|\.|export|mkdir|wget|curl|apt|apt-get|uv|uvx|poetry|make|pytest|tox|bash|sh|torchrun|accelerate|unzip|tar|cp|mv|virtualenv|cmake|\.\/\S+|[A-Z_]+=\S+)(\s|$)/;
const PLACEHOLDER = /<[^<>|\n]+>|\byour[_\s-]|\bYour[A-Z]|\bYOUR_|path\/to|very_long|\b(data|train|test|input|text|queries)\.txt\b|\bmodel\.bin\b|(^|\s)\.\.\.(\s|$)/;
/** A comment such as `# ...` leaves nothing for the reader to fill in. */
const hasBlanks = (text: string) => PLACEHOLDER.test(text.replace("<<'END_OF_EXAMPLE'", "").replace(/(^|\s)#.*$/gm, ""));
/** Getting the data ready comes before the demo and is not one itself. */
const PREPARES = /\b(prepare|preprocess|download)[\w-]*\.(py|sh)\b/;
/** An option that keeps a command off the GPU */
const ON_CPU = /(^|\s)(CUDA_VISIBLE_DEVICES=(-1|""|'')?\s|(--?|\+)?(device|accelerator)[=\s]["']?cpu\b|--(no|disable)[-_](cuda|gpu)\b|--(use[-_])?cpu([-_]only)?(\s|$))/;
const COMPOUND = /^\s*(for|while|if|case)\b|<<-?\s*['"]?\w+/m;

function classify(text: string): Kind {
  const t = text.replace(/^sudo\s+(-\S+\s+)*/, "").replace(/^([A-Z_]+=\S*\s+)+/, "");
  if (/^git clone\b/.test(t)) return "clone";
  if (/^cd\b/.test(t)) return "cd";
  if (/^(source|\.)\s|(^|\s)(-m venv|virtualenv|(conda|mamba) (env )?(create|activate)|uv venv)\b/.test(t)) return "env";
  if (/\bpip3? install\b|^(apt|apt-get|conda|mamba|poetry|uv) |\bsetup\.py (install|develop)\b|^(make|cmake|mkdir|wget|curl|unzip|tar|cp|mv|export)\b/.test(t))
    return "install";
  return "run";
}

function shellCommands(block: string): string[] {
  let lines = block.replace(/\s*\\\r?\n\s*/g, " ").split(/\r?\n/);
  const prompted = lines.filter((l) => /^\s*\$\s+\S/.test(l));
  if (prompted.length > 0) lines = prompted.map((l) => l.replace(/^\s*\$\s+/, ""));
  lines = lines.map((l) => l.trimEnd()).filter((l) => l.trim() && !/^\s*#/.test(l));
  if (lines.length === 0) return [];
  if (prompted.length === 0 && !PROGRAMS.test(lines[0].trim()) && !/^(for|while|if) .*(do|then)$/.test(lines[0].trim())) return [];
  if (COMPOUND.test(lines.join("\n"))) return [lines.join("\n")];
  lines = lines.map((l) => l.trim().replace(/\s+#\s.*$/, ""));
  // Without prompts, a line that is not a command means the block also shows output.
  return prompted.length > 0 || lines.every((l) => PROGRAMS.test(l)) ? lines.flatMap(splitChain) : [];
}

/** `a && b` stops at the first failure, just like two steps do, so each part gets its own result. */
const splitChain = (line: string): string[] => (/['"`(|;]/.test(line) ? [line] : line.split(/\s+&&\s+/));

/** Rewrites the parts of reStructuredText that matter here, headings and code blocks, as Markdown. */
function fromRst(text: string): string {
  const out: string[] = [];
  let code: { indent: number } | null = null;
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
      if (indent > 0 && indent >= code.indent) {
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
    } else if (line.trim() && /^([-=~^"*])\1{2,}\s*$/.test(lines[i + 1] ?? "")) {
      out.push(`# ${line}`);
      i++;
    } else out.push(line);
  }
  if (code) out.push("```");
  return out.join("\n");
}

function readSections(markdown: string): Section[] {
  const sections: Section[] = [{ heading: "", commands: [] }];
  const current = () => sections[sections.length - 1];
  const add = (texts: string[]) => current().commands.push(...texts.map((text) => ({ text, kind: classify(text) })));

  let fence: { marker: string; language: string; lines: string[] } | null = null;
  let indented: string[] = [];
  const endIndented = () => {
    // Indented text is often a list, so only trust it when it shows a prompt.
    if (indented.some((l) => /^\s*\$\s/.test(l))) add(shellCommands(indented.join("\n")));
    indented = [];
  };

  const source = /^\.\. [\w-]+::/m.test(markdown) ? fromRst(markdown) : markdown;
  for (const line of source.split(/\r?\n/)) {
    if (fence) {
      if (line.trim().startsWith(fence.marker)) {
        const body = fence.lines.join("\n");
        if (SHELL.test(fence.language)) add(shellCommands(body));
        else if (PYTHON.test(fence.language) && !hasBlanks(body) && !/^>>>/m.test(body))
          current().commands.push({ text: `python3 - <<'END_OF_EXAMPLE'\n${body}\nEND_OF_EXAMPLE`, kind: "run" });
        fence = null;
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
      indented.push(line);
      continue;
    }
    endIndented();
    const heading = line.match(/^#{1,6}\s+(.+)/);
    if (heading) sections.push({ heading: heading[1], commands: [] });
    // "First `pip install pytest`, then:" is part of the guide too.
    else for (const [, text] of line.matchAll(/`+((?:sudo )?pip3? install [^`]+)`/g))
      current().commands.push({ text: text.trim(), kind: "install", inline: true });
  }
  endIndented();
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
    const packages = (text.match(/\binstall\s+(.*)/)?.[1] ?? "")
      .split(/\s+/)
      .filter((w) => /^['"]?[a-z]/i.test(w))
      .map((w) => w.replace(/['"]|[=<>~!].*/g, ""));
    if (packages.length === 0) return "Install packages";
    return `Install ${packages[0]}${packages.length > 1 ? ` and ${packages.length - 1} more` : ""}`;
  }
  if (text.includes("END_OF_EXAMPLE")) return "Run the example code";
  if (/\bpytest\b|\bunittest\b/.test(text)) return "Run the tests";
  const script = text.match(/([\w-]+\.(py|sh))\b/)?.[1];
  return `Run ${script ?? text.split(/\s+/).slice(0, 2).join(" ")}`;
}

/** What a command runs, without its options: `python train.py config.py --lr=1` gives `python train.py config.py`. */
const target = (text: string) => text.replace(/^([A-Z_]+=\S*\s+)+/, "").match(/^\S+(\s+-m\s+\S+)?(\s+(?!-|device=)\S+)*/)?.[0] ?? "";

/** Many guides show a command for a GPU first and the same one for a CPU further down. */
function cpuForm({ text }: Command, places: Section[]): string | undefined {
  const wanted = target(text);
  if (ON_CPU.test(text) || !wanted.includes(" ")) return undefined;
  return places.flatMap((s) => s.commands).find((c) => c.kind === "run" && ON_CPU.test(c.text) && target(c.text) === wanted && !hasBlanks(c.text))?.text;
}

/** The folder `git clone` would create, as the guide's own `cd` expects it. */
function cloneFolder(command: string | undefined, repo: string): string {
  const [, url, folder] = command?.match(/^git clone\s+(?:-\S+\s+)*(\S+)(?:\s+([\w.-]+))?/) ?? [];
  const name = folder ?? url?.replace(/\/+$/, "").split("/").pop()?.replace(/\.git$/, "") ?? "";
  return /^\w[\w.-]*$/.test(name) ? name : repo.split("/")[1];
}

/**
 * Reads a guide with fixed rules: the first section that installs something, then the first
 * commands that run something. Returns null when the guide has no command to run at all.
 */
export function readGuide(markdown: string, repo: string, commit: string): GuideStep[] | null {
  const sections = readSections(markdown);
  const usable = (c: Command) => c.kind === "clone" || !hasBlanks(c.text);

  const runIndex = sections.findIndex((s) => s.commands.some((c) => c.kind === "run" && usable(c)));
  const runSection = sections[runIndex];
  // An install mentioned in passing after the first example comes too late for someone reading in order.
  const installSection = sections.find((s, i) =>
    s.commands.some((c) => c.kind === "clone" || (c.kind === "install" && (!c.inline || runIndex < 0 || i <= runIndex))),
  );
  const clone = installSection?.commands.find((c) => c.kind === "clone");
  let setup = (installSection?.commands ?? []).filter((c) => c.kind !== "run" && c.kind !== "clone" && usable(c));
  // "or `pip install x`" next to a full block is another way, not one more step.
  if (setup.some((c) => c.kind === "install" && !c.inline)) setup = setup.filter((c) => !c.inline);
  if (setup.some((c) => /\bpip3? install\b/.test(c.text))) setup = setup.filter((c) => !/^(conda|mamba)\b/.test(c.text));

  const run: RunCommand[] = [];
  let runs = 0;
  for (const command of runSection?.commands ?? []) {
    if (runs === MAX_RUN_COMMANDS) break;
    if (!usable(command) || command.kind === "clone") continue;
    if (runSection === installSection && command.kind !== "run") continue;
    // Already there, as the CPU form of an earlier command.
    if (run.some((c) => c.onCpu === command.text)) continue;
    run.push(command.kind === "run" ? { ...command, onCpu: cpuForm(command, [runSection, ...sections]) } : command);
    if (command.kind === "run" && !PREPARES.test(command.text)) runs++;
  }
  if (setup.length === 0 && run.length === 0) return null;

  const folder = cloneFolder(clone?.text, repo);
  // Only the `cd` into the project itself belongs to cloning it.
  const entersFolder = setup.findIndex(
    (c) => c.kind === "cd" && c.text.replace(/^cd\s+(\.\/)?|\/+$/g, "").toLowerCase() === folder.toLowerCase(),
  );
  const cd = entersFolder >= 0 ? setup.splice(entersFolder, 1)[0].text : `cd ${folder}`;
  // Someone who installs the published package never has the source. Its folder would even hide the package.
  const plainName = (name: string) => name.toLowerCase().replace(/[-_.]/g, "");
  const published =
    !clone &&
    run.every((c) => c.text.includes("END_OF_EXAMPLE")) &&
    setup.some((c) => /\bpip3? install\b/.test(c.text) && c.text.split(/\s+/).some((w) => plainName(w) === plainName(repo.split("/")[1]))) &&
    !setup.some((c) => /\s-r\s|\s\.(\s|$)|setup\.py/.test(c.text));
  const steps: Omit<GuideStep, "id">[] = [
    published
      ? {
          name: "Start in an empty folder",
          kind: "setup",
          commands: ["mkdir ~/work", "cd ~/work"],
          note: "The guide installs the published package, so the source is not needed.",
        }
      : {
          name: "Clone the project",
          kind: "setup",
          commands: [`git clone https://github.com/${repo} ${folder}`, cd, `git checkout -q ${commit}`],
        },
  ];

  const env = setup.filter((c) => c.kind === "env").map((c) => c.text);
  if (env.length > 0) steps.push({ name: "Create environment", kind: "setup", commands: env });
  // `sudo pip` and `pip --user` install outside environments, so an extra one would hide or refuse them.
  else if (!setup.some((c) => /\bsudo\b.*\bpip3?\b|\bpip3? install\b.*\s--user\b/.test(c.text)))
    steps.push({
      name: "Create environment",
      kind: "setup",
      commands: ["python3 -m venv ~/venv", "source ~/venv/bin/activate"],
      note: "The guide does not mention an environment, so a clean one was added.",
    });

  // A command that only moves around or sets a variable belongs to the step after it.
  let pending: string[] = [];
  for (const command of [...setup.filter((c) => c.kind !== "env"), ...run] as RunCommand[]) {
    const { onCpu } = command;
    const withoutGpu = onCpu && {
      commands: [...pending, onCpu],
      note: `This machine has no GPU, so this is the command that the guide gives for a CPU. With a GPU it is: ${command.text}`,
    };
    pending.push(command.text);
    if (command.kind === "cd" || /^(export|mkdir)\b/.test(command.text)) continue;
    steps.push({ name: nameOf(command), kind: command.kind === "run" ? "run" : "setup", commands: pending, ...(withoutGpu && { withoutGpu }) });
    pending = [];
  }
  return steps.map((step, i) => ({ id: `s${i + 1}`, ...step }));
}
