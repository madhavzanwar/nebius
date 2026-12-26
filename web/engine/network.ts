import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
export const NETWORK = "gpu-setup-checker";
export const GUARD_IMAGE = "gpu-setup-checker/guard";
/** The name of the network card on the host. The rules hold for everything that comes from it. */
const BRIDGE = "gsc-machines";

/** Addresses that are not on the internet: this computer, its network, and the services of a cloud provider. */
const PRIVATE = [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24",
  "192.168.0.0/16", "198.18.0.0/15", "224.0.0.0/3",
];

/** An address and port that the server's own settings open, such as a pip mirror */
export interface Opening {
  ip: string;
  port: number;
}

/**
 * The code of a stranger's project runs on the test machines. It may use the web, and nothing else:
 * not this computer, not other computers near it, not the other test machines, and no mail servers.
 */
export function networkRules(openings: Opening[]): string {
  const add = (rule: string) => `iptables -w -A GSC-NEW ${rule}`;
  const refuse = "-j REJECT";
  const fill = (chain: string, rules: string[]) => [
    `iptables -w -N ${chain} 2>/dev/null || true`,
    // Built aside and switched in one step, so there is no moment without rules while other tests run.
    "iptables -w -N GSC-NEW 2>/dev/null || iptables -w -F GSC-NEW",
    ...rules,
  ];
  const common = [
    add("-m conntrack --ctstate ESTABLISHED,RELATED -j RETURN"),
    add("-p udp --dport 53 -j RETURN"),
    add("-p tcp --dport 53 -j RETURN"),
    // The address as the machine asked for it. Docker rewrites it when the mirror runs in a container,
    // and would then refuse the way from one of its networks to another.
    ...openings.map(({ ip, port }) => add(`-p tcp -m conntrack --ctorigdst ${ip} --ctorigdstport ${port} -j ACCEPT`)),
  ];
  const chain = (hook: "INPUT" | "FORWARD", name: string, rules: string[]) => [
    ...fill(name, rules),
    // A new jump goes first and the old one goes after it, so one of the two always counts.
    `iptables -w -I ${hook} 1 -i ${BRIDGE} -j GSC-NEW`,
    `while iptables -w -D ${hook} -i ${BRIDGE} -j ${name} 2>/dev/null; do :; done`,
    `iptables -w -F ${name}`,
    `iptables -w -X ${name}`,
    `iptables -w -E GSC-NEW ${name}`,
  ];
  return [
    "set -e",
    ...chain("INPUT", "GSC-HOST", [...common, add(refuse)]),
    ...chain("FORWARD", "GSC-WEB", [
      ...common,
      ...PRIVATE.map((range) => add(`-d ${range} ${refuse}`)),
      add("-p tcp -m multiport --dports 80,443 -j RETURN"),
      add(refuse),
    ]),
  ].join("\n");
}

/** Two tests that start together must not build the rules at the same time. */
let last: Promise<void> = Promise.resolve();

/** Makes the network of the test machines and its rules. A restart of the computer or of Docker removes the rules, so this runs before each test. */
export function guardNetwork(openings: Opening[]): Promise<void> {
  const set = async () => {
    const exists = await run("docker", ["network", "inspect", NETWORK]).then(() => true, () => false);
    if (!exists)
      await run("docker", [
        "network", "create", "--driver", "bridge",
        "--opt", `com.docker.network.bridge.name=${BRIDGE}`, "--opt", "com.docker.network.bridge.enable_icc=false", NETWORK,
      ]);
    await run("docker", ["run", "--rm", "--network", "host", "--cap-drop", "ALL", "--cap-add", "NET_ADMIN", "--cap-add", "NET_RAW", GUARD_IMAGE, "sh", "-c", networkRules(openings)]);
  };
  // Another server on this computer may be changing the rules at the same moment.
  const retry = async () => {
    for (let left = 3; ; left--)
      try {
        return await set();
      } catch (error) {
        if (left === 0) throw error;
        await new Promise((done) => setTimeout(done, 500 + Math.random() * 1500));
      }
  };
  const next = last.catch(() => {}).then(retry);
  last = next;
  return next;
}
