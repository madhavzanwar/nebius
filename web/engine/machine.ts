import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import type { Machine } from "@/lib/run";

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
    await run("docker", ["image", "inspect", ...MACHINES.map((m) => m.image)], { maxBuffer: 1 << 24 });
  } catch (error) {
    const text = String((error as { stderr?: string }).stderr ?? error);
    throw new EngineError(
      /No such image/i.test(text)
        ? "The test machines are not built yet. Run npm run machines, then try again."
        : "Docker is not running on this server. Start Docker, then try again.",
    );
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

const ENV = {
  DEBIAN_FRONTEND: "noninteractive",
  MPLBACKEND: "Agg",
  PIP_DISABLE_PIP_VERSION_CHECK: "1",
  PIP_PROGRESS_BAR: "off",
  PYTHONUNBUFFERED: "1",
  TERM: "dumb",
};

/** "downloading" means that even the longest limit was not enough to fetch everything */
export type Outcome = "passed" | "failed" | "timeout" | "downloading";

/** The progress line of a download that is not complete: from tqdm, the `45% 5MB/s` kind, or the dots of wget. */
export const isDownloading = (line: string): boolean =>
  /(^|\s)\d?\d(\.\d+)?%.*\d\s?[kMGT]?i?B\/s/i.test(line) || /^\s*\d+[KMG][\s.]+\d?\d%/.test(line);

/**
 * Files pip already downloaded during one run, shared by its machines so that a retest does not
 * fetch gigabytes again. Never shared between runs: one project's code could tamper with it.
 */
export class Downloads {
  private readonly names = ["dev", "root"].map((user) => `${LABEL}-${randomUUID().slice(0, 12)}-${user}`);

  /** pip only uses a cache folder that belongs to its user, so sudo needs its own. */
  get mounts(): string[] {
    const [dev, root] = this.names;
    return ["--volume", `${dev}:/home/dev/.cache/pip`, "--volume", `${root}:/root/.cache/pip`];
  }

  async remove(): Promise<void> {
    await run("docker", ["volume", "rm", "--force", ...this.names]).catch(() => {});
  }
}

/** One throwaway container. The project's code runs in here and gets no keys and no host files. */
export class Container {
  private constructor(private readonly name: string) {}

  static async start(machine: TestMachine, downloads: Downloads): Promise<Container> {
    const name = `${LABEL}-${randomUUID().slice(0, 12)}`;
    const ca = extraCa();
    await run("docker", [
      "run", "--detach", "--rm", "--init", "--name", name, "--label", LABEL,
      "--memory", "6g", "--cpus", "2", "--pids-limit", "2048",
      ...downloads.mounts,
      ...extraHosts().flatMap((pair) => ["--add-host", pair.replace("=", ":")]),
      ...Object.entries(ENV).flatMap(([k, v]) => ["--env", `${k}=${v}`]),
      ...(ca ? ["--volume", `${ca}:/usr/local/share/ca-certificates/extra.crt:ro`, "--env", "SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt", "--env", "REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt"] : []),
      // The container removes itself even if this server dies.
      machine.image, "sleep", "7200",
    ]);
    const container = new Container(name);
    const index = pipIndex();
    const pipConf = [
      "[global]",
      ...(ca ? ["cert = /etc/ssl/certs/ca-certificates.crt"] : []),
      ...(index ? [`index-url = ${index}`, `trusted-host = ${new URL(index).hostname}`] : []),
    ].join("\n");
    if (ca || index)
      await run("docker", ["exec", "--user", "root", "--env", `PIP_CONF=${pipConf}`, name, "sh", "-c",
        `${ca ? "cat /usr/local/share/ca-certificates/extra.crt >> /etc/ssl/certs/ca-certificates.crt && " : ""}printf '%s\\n' "$PIP_CONF" > /etc/pip.conf`]);
    return container;
  }

  /**
   * Runs one command as a user would type it. The folder and exported variables carry over to
   * the next command, so `cd` and activating an environment work as they do in a terminal.
   * With a `longest` limit, the time spent on downloads does not count towards the normal one.
   */
  exec(command: string, limitSeconds: number, onLine: (text: string) => void, input?: string, longest = limitSeconds): Promise<Outcome> {
    const script = [
      `trap 'code=$?; { export -p; printf "cd %q\\n" "$PWD"; } > /tmp/.shell-state; exit $code' EXIT`,
      "[ -f /tmp/.shell-state ] && . /tmp/.shell-state",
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
      const clock = setInterval(() => {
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
        if (rest) emit(rest);
        const outOfTime = Date.now() - started >= longest * 1000;
        if (code === 0) resolve("passed");
        else if (stopped || (outOfTime && longest === limitSeconds)) resolve("timeout");
        else resolve(outOfTime ? "downloading" : "failed");
        if (code === 137 && !stopped && !outOfTime) onLine("Killed");
      });
    });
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
