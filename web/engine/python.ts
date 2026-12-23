import type { Files } from "./fix";

/** Files where a project says which Python it is tested with. They are read as evidence and never changed. */
export const PYTHON_FILE = /^(tox\.ini|\.travis\.yml|\.python-version|runtime\.txt|environment\.ya?ml|\.readthedocs\.ya?ml|\.github\/workflows\/[\w.-]+\.ya?ml)$/;

/** The versions uv can install on any Ubuntu */
const AVAILABLE = [8, 9, 10, 11, 12, 13, 14].map((minor) => `3.${minor}`);
const minor = (version: string) => Number(version.split(".")[1] ?? 0);

/** Whether a version such as 3.8 fits a range such as ">=3.6,<3.12". Patch versions are left out, because uv takes the newest. */
export function fits(version: string, range: string): boolean {
  return [...range.matchAll(/(>=|<=|==|!=|~=|\^|<|>)\s*3\.(\d+)(\.\*)?/g)].every(([, sign, bound, any]) => {
    const difference = minor(version) - Number(bound);
    if (sign === "<") return difference < 0;
    if (sign === "<=") return difference <= 0;
    if (sign === "==") return difference === 0;
    if (sign === "!=") return !any || difference !== 0;
    return difference >= 0;
  });
}

/** "Python 3.6+", "Python 3.6 or newer" and ">=3.6" name a limit, not a version that someone tested. */
const LIMIT = String.raw`(?!\d|(?:\.\d+)?\s*(?:\+|(?:or|and) (?:newer|later|higher|above|greater|up)))`;
const CI_VERSION = new RegExp(String.raw`(?<![\d.]|[<>=!~^]=?\s*["']?)3\.(\d{1,2})${LIMIT}`, "gi");
const NEXT_TO_PYTHON = new RegExp(String.raw`[^\n]*?python[\s:=-]*(?:version)?[\s:=-]*["']?3\.(\d{1,2})${LIMIT}`, "gi");

/** The versions a project names: the ones it is tested with, and the ones its guide and package data mention. */
export function namedPythons(files: Files): string[] {
  const found = Object.entries(files).flatMap(([path, whole]) => {
    const text = whole.split("\n").filter((l) => l.length <= 1000).join("\n");
    if (path === ".python-version") return [...text.matchAll(/^3\.(\d+)/gm)];
    // py38 and py{36,38}
    if (path === "tox.ini") return [...text.matchAll(/(?:\bpy|[{,])3(\d{1,2})(?=[,}\s-]|$)/gm)];
    if (/^\.(travis|github)/.test(path))
      // A line about Python, and the list below it
      return [...text.matchAll(/python[^\n]*(?:\n\s*-\s*["']?3\.\d+[^\n]*)*/gi)].flatMap((m) => [...m[0].matchAll(CI_VERSION)]);
    return [...text.matchAll(NEXT_TO_PYTHON)].filter((m) => !/\bnot\b|n't\b|\bdrop/i.test(m[0]));
  });
  return [...new Set(found.map((m) => `3.${m[1]}`))].sort((a, b) => minor(a) - minor(b));
}

/** The range a project's own package data allows, such as python_requires */
const allowed = (files: Files) =>
  Object.values(files).flatMap((text) => text.match(/^\s*(?:python_requires|requires-python)\s*=\s*["']?([^"'\n]+)/m)?.[1] ?? []).join(",");

interface Evidence {
  /** The Python where the step failed */
  current: string;
  /** The range that the error allows, if it says so */
  range?: string;
  /** Pythons where every step of the same guide worked */
  worked: string[];
  files: Files;
}

/** Picks another Python for the project, best evidence first. Null when nothing shows that another one would help. */
export function choosePython({ current, range, worked, files }: Evidence): { version: string; reason: string } | null {
  const named = namedPythons(files);
  // Without a range from the error, only a project that names nothing as new as this Python shows that it is too new.
  const limit = range ?? (named.length > 0 && named.every((v) => minor(v) < minor(current)) ? `<${current}` : null);
  if (!limit || fits(current, limit)) return null;
  const usable = AVAILABLE.filter((v) => fits(v, `${limit},${allowed(files)}`));
  const pick = (list: string[]) => usable.findLast((v) => list.includes(v));
  const proven = pick(worked);
  if (proven) return { version: proven, reason: "The same steps already worked with it." };
  const own = pick(named);
  if (own) return { version: own, reason: "It is the newest fitting version that the project itself names." };
  if (!range) return null;
  const distance = (v: string) => Math.abs(minor(v) - minor(current));
  const closest = usable.toSorted((a, b) => distance(a) - distance(b))[0];
  return closest ? { version: closest, reason: "It is the closest version that fits." } : null;
}
