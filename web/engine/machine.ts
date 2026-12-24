import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import type { Machine } from "@/lib/run";
import { GUARD_IMAGE, guardNetwork, NETWORK, type Opening } from "./network";

const run = promisify(execFile);
export const LABEL = "gpu-setup-checker";

export interface TestMachine extends Machine {
  image: string;
}

export const MACHINES: TestMachine[] = [
  { id: "py310-cpu", python: "3.10", os: "Ubuntu 22.04", gpu: null, image: `${LABEL}/py310` },
  { id: "py312-cpu", python: "3.12", os: "Ubuntu 24.04", gpu: null, image: `${LABEL}/py312` },
];

export class EngineError extends Error {}

export async function checkMachines(): Promise<void> {
  try {
    await run("docker", ["image", "inspect", ...MACHINES.map((m) => m.image), GUARD_IMAGE], { maxBuffer: 1 << 24 });
  } catch (error) {
    const text = String((error as { stderr?: string }).stderr ?? error);
    throw new EngineError(
      /No such image/i.test(text)
        ? "The test machines are not built yet. Run npm run machines, then try again."
        : "Docker is not running on this server. Start Docker, then try again.",
    );
  }
  try {
    await guardNetwork(openings());
  } catch (error) {
    console.error(error);
    throw new EngineError("The network of the test machines could not be closed off, so nothing was started. The server log says why.");
  }
}

/**
 * A company network may re-sign HTTPS traffic with its own certificate. TEST_MACHINE_CA is the
 * path of a CA bundle that the machines should then trust.
 */
const extraCa = () => {
  const path = process.env.TEST_MACHINE_CA;
  return path && existsSync(path) ? path : null;
};

/** A pip mirror of your own, so that big packages are fetched once. Machines can only read from it. */
const pipIndex = () => process.env.TEST_MACHINE_PIP_INDEX || null;

/** Fixed addresses for some hosts, as "host=ip,host=ip", for networks that only reach them through a relay. */
const extraHosts = () => (process.env.TEST_MACHINE_HOSTS ?? "").split(",").filter((pair) => /^[\w.-]+=[\d.]+$/.test(pair));

/** What the two settings above need to reach */
export const openings = (): Opening[] => {
  const index = pipIndex() && new URL(pipIndex()!);
  return [
    ...(index && /^[\d.]+$/.test(index.hostname) ? [{ ip: index.hostname, port: Number(index.port) || (index.protocol === "https:" ? 443 : 80) }] : []),
    ...[...new Set(extraHosts().map((pair) => pair.split("=")[1]))].flatMap((ip) => [{ ip, port: 443 }, { ip, port: 80 }]),
  ];
};

/** A test stops when less than this is free, before the disk of the server is full. */
const MIN_FREE_GB = Number(process.env.MIN_FREE_DISK_GB) || 8;
/** A program that prints more than this only fills the memory of the server. */
const MAX_OUTPUT = 100_000_000;

/** Each machine may use this many CPUs. */
const CPUS = "2";

const ENV = {
  DEBIAN_FRONTEND: "noninteractive",
  MPLBACKEND: "Agg",
  // A container still sees every CPU of the host. With one thread for each, PyTorch and NumPy only slow themselves down.
  OMP_NUM_THREADS: CPUS,
  PIP_DISABLE_PIP_VERSION_CHECK: "1",
  PIP_PROGRESS_BAR: "off",
  PYTHONUNBUFFERED: "1",
  TERM: "dumb",
};

const quote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/** "downloading" means that even the longest limit was not enough to fetch everything */
export type Outcome = "passed" | "failed" | "timeout" | "downloading";

interface ExecOptions {
  /** Text for the standard input */
  input?: string;
  /** A shell command that runs next to this one */
  watcher?: string;
  /** With it, the time spent on downloads does not count towards the normal limit. */
  longest?: number;
}

/** The progress line of a download that is not complete: from tqdm, the `45% 5MB/s` kind, or the dots of wget. */
export const isDownloading = (line: string): boolean =>
  /(^|\s)\d?\d(\.\d+)?%.*\d\s?[kMGT]?i?B\/s/i.test(line) || /^\s*\d+[KMG][\s.]+\d?\d%/.test(line);

/**
 * Files pip already downloaded during one run, shared by its machines so that a retest does not
 * fetch gigabytes again. Never shared between runs: one project's code could tamper with it.
 */
export class Downloads {
  private readonly name = `${LABEL}-${randomUUID().slice(0, 12)}-pip`;

  /** One folder for pip with and without sudo, because a fix often takes the sudo away. */
  get mounts(): string[] {
    return ["--volume", `${this.name}:/home/dev/.cache/pip`, "--volume", `${this.name}:/root/.cache/pip`];
  }

  /**
   * With sudo, pip wants the folder to belong to root. Without it, being allowed to write is enough.
   * Another machine may be moving files in there at the same time, so an error here means nothing.
   */
  static readonly open = "chown root:root /root/.cache/pip; chmod -R a+rwX /root/.cache/pip 2>/dev/null; true";

  async remove(): Promise<void> {
    await run("docker", ["volume", "rm", "--force", this.name]).catch(() => {});
  }
}

/** One throwaway container. The project's code runs in here and gets no keys, no host files and only the web. */
export class Container {
  private constructor(private readonly name: string) {}

  /** The folder and variables that the next command starts with. Set it to an earlier value to go back. */
  state = 0;
  private lastState = 0;
  /** Why we stopped the machine ourselves */
  private stopped: EngineError | null = null;

  /** Ends the machine. The command that is running then reports the reason. */
  private stop(reason: string): void {
    this.stopped ??= new EngineError(reason);
    void this.remove();
  }

  private async checkDisk(): Promise<void> {
    const free = await run("docker", ["exec", this.name, "df", "--output=avail", "-BG", "/"]).then((r) => Number(r.stdout.match(/(\d+)G/)?.[1] ?? NaN), () => NaN);
    if (free < MIN_FREE_GB) this.stop("The disk of the test server is almost full, so this machine was stopped. This says nothing about the guide.");
  }

  static async start(machine: TestMachine, downloads: Downloads): Promise<Container> {
    const name = `${LABEL}-${randomUUID().slice(0, 12)}`;
    const ca = extraCa();
    await run("docker", [
      "run", "--detach", "--rm", "--init", "--name", name, "--label", LABEL,
      "--network", NETWORK,
      "--memory", "6g", "--memory-swap", "6g", "--cpus", CPUS, "--pids-limit", "2048",
      // Not needed to install or run anything, but useful for an attack
      ...["NET_RAW", "MKNOD", "SETPCAP"].flatMap((c) => ["--cap-drop", c]),
      ...(process.env.TEST_MACHINE_RUNTIME ? ["--runtime", process.env.TEST_MACHINE_RUNTIME] : []),
      ...downloads.mounts,
      ...extraHosts().flatMap((pair) => ["--add-host", pair.replace("=", ":")]),
      ...Object.entries(ENV).flatMap(([k, v]) => ["--env", `${k}=${v}`]),
      ...(ca ? ["--volume", `${ca}:/usr/local/share/ca-certificates/extra.crt:ro`, "--env", "SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt", "--env", "REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt"] : []),
      // uv does not read the settings of pip.
      ...(pipIndex() ? ["--env", `UV_DEFAULT_INDEX=${pipIndex()}`, "--env", "UV_NO_CACHE=1"] : []),
      // The container removes itself even if this server dies.
      machine.image, "sleep", "7200",
    ]);
    const container = new Container(name);
    await run("docker", ["exec", "--user", "root", name, "sh", "-c", Downloads.open]);
    const index = pipIndex();
    const pipConf = [
      "[global]",
      ...(ca ? ["cert = /etc/ssl/certs/ca-certificates.crt"] : []),
      // The mirror already keeps the downloads. A second copy only fills the disk.
      ...(index ? [`index-url = ${index}`, `trusted-host = ${new URL(index).hostname}`, "no-cache-dir = true"] : []),
    ].join("\n");
    if (ca || index)
      await run("docker", ["exec", "--user", "root", "--env", `PIP_CONF=${pipConf}`, name, "sh", "-c",
        `${ca ? "cat /usr/local/share/ca-certificates/extra.crt >> /etc/ssl/certs/ca-certificates.crt && " : ""}printf '%s\\n' "$PIP_CONF" > /etc/pip.conf`]);
    await container.checkDisk();
    return container;
  }

  /**
   * Runs one command as a user would type it. The folder and exported variables carry over to
   * the next command, so `cd` and activating an environment work as they do in a terminal.
   */
  exec(command: string, limitSeconds: number, onLine: (text: string) => void, { input, watcher, longest = limitSeconds }: ExecOptions = {}): Promise<Outcome> {
    if (this.stopped) return Promise.reject(this.stopped);
    const from = `/tmp/.shell-state-${this.state}`;
    this.state = ++this.lastState;
    const to = `/tmp/.shell-state-${this.state}`;
    const script = [
      `trap 'code=$?; set +a; { export -p; printf "cd %q\\n" "$PWD"; } > ${to}; ${watcher ? "kill $watcher 2>/dev/null; " : ""}exit $code' EXIT`,
      // The copy stays in use when the command is killed before it can write its own.
      `[ -f ${from} ] && cp ${from} ${to} && . ${from}`,
      ...(watcher ? [`{ ${watcher}; } >/dev/null 2>&1 & watcher=$!; disown`] : []),
      // Without this, `python a.py | tee log` counts as working even when a.py stops with an error.
      "set -o pipefail",
      // Every command gets a shell of its own, so a variable that one sets has to be exported for the next.
      "set -a",
      command,
    ].join("\n");
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const child = spawn("docker", ["exec", ...(input === undefined ? [] : ["-i"]), this.name, "timeout", "-k", "5", String(longest), "bash", "-c", `exec 2>&1\n${script}`], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input);
      // Processes started with sudo can outlive `timeout`, so the whole machine goes instead.
      let last = setTimeout(() => void this.remove(), (longest + 20) * 1000);
      let rest = "";
      let line = "";
      let stopped = false;
      let worked = 0;
      let printed = 0;
      let seconds = 0;
      const clock = setInterval(() => {
        if (++seconds % 10 === 0) void this.checkDisk();
        const now = rest.split("\r").findLast((l) => l.trim()) ?? line;
        if (longest === limitSeconds || stopped || isDownloading(now) || ++worked < limitSeconds) return;
        stopped = true;
        clearTimeout(last);
        last = setTimeout(() => void this.remove(), 20_000);
        run("docker", ["exec", this.name, "pkill", "-o", "-x", "timeout"]).catch(() => {});
      }, 1000);
      const emit = (raw: string) => {
        // A progress bar rewrites its line; keep what the user would see at the end.
        const text = raw.replace(/\r+$/, "").split("\r").pop()!.replace(/\x1b\[[\d;?]*[ -/]*[@-~]/g, "");
        onLine(text.length > 2000 ? `${text.slice(0, 2000)}…` : text);
      };
      const read = (chunk: string) => {
        printed += chunk.length;
        if (printed > MAX_OUTPUT) return this.stop("The program printed far too much, so this machine was stopped.");
        const lines = (rest + chunk).split("\n");
        rest = lines.pop()!.slice(-100_000);
        line = lines.findLast((l) => l.trim()) ?? line;
        lines.forEach(emit);
      };
      child.stdout.setEncoding("utf8").on("data", read);
      child.stderr.setEncoding("utf8").on("data", read);
      child.on("error", reject);
      child.on("close", (code) => {
        clearTimeout(last);
        clearInterval(clock);
        if (this.stopped) return reject(this.stopped);
        if (rest) emit(rest);
        const outOfTime = Date.now() - started >= longest * 1000;
        // In `yes | head` the first program is cut off when the second has enough. That is no error.
        if (code === 0 || (code === 141 && command.includes("|"))) resolve("passed");
        else if (stopped || (outOfTime && longest === limitSeconds)) resolve("timeout");
        else resolve(outOfTime ? "downloading" : "failed");
        if (code === 137 && !stopped && !outOfTime) onLine("Killed");
      });
    });
  }

  /** The full path of a file as the next command would find it */
  async fullPath(file: string): Promise<string> {
    let full = "";
    await this.exec(`realpath -m -- ${quote(file)}`, 30, (line) => (full = line));
    return full;
  }

  /**
   * Runs a command and stops it once `file` is there and no longer grows. The answer is then "ready".
   * A file that appears just before the limit still gets a minute to be written completely.
   */
  async execUntil(file: string, command: string, limitSeconds: number, onLine: (text: string) => void): Promise<Outcome | "ready"> {
    const size = `$(du -sb -- ${quote(file)} | cut -f1)`;
    // The parent of the shell is `timeout`, which passes the signal on to everything the command started.
    const watcher = [
      "SECONDS=0; rm -f /tmp/.file-ready",
      `until [ -s ${quote(file)} ]; do [ $SECONDS -lt ${limitSeconds} ] || kill $PPID; sleep 1; done`,
      `until old=${size}; sleep 5; [ "$old" = "${size}" ]; do :; done`,
      "touch /tmp/.file-ready; kill $PPID",
    ].join("; ");
    const started = Date.now();
    const outcome = await this.exec(command, limitSeconds + 60, onLine, { watcher });
    if (outcome === "passed") return outcome;
    if ((await this.exec("[ -e /tmp/.file-ready ]", 30, () => {})) === "passed") return "ready";
    return Date.now() - started >= limitSeconds * 1000 ? "timeout" : "failed";
  }

  /** Pictures that appeared in the home folder since `mark` was called. */
  mark = () => this.exec("touch /tmp/.pictures-from-here", 30, () => {});

  async newPictures(): Promise<{ path: string; bytes: Buffer }[]> {
    const lines: string[] = [];
    await this.exec(
      `find ~ -newer /tmp/.pictures-from-here -type f \\( -name '*.png' -o -name '*.jpg' \\) -size -2000k -not -path '*/site-packages/*' -not -path '*/.*' -print0 2>/dev/null | head -z -n 3 | while IFS= read -r -d '' f; do printf '\\n:%s\\n' "$(basename "$f" | tr -d '\\n')"; base64 "$f"; done`,
      60,
      (line) => lines.push(line),
    );
    return lines.join("\n").split(/^:/m).slice(1).map((part) => {
      const [path, ...data] = part.split("\n");
      return { path, bytes: Buffer.from(data.join(""), "base64") };
    });
  }

  async remove(): Promise<void> {
    await run("docker", ["rm", "--force", this.name]).catch(() => {});
  }
}
