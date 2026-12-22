import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RunEvent, RunPlan, RunReport } from "@/lib/run";

export interface SavedRun {
  plan: RunPlan;
  report: RunReport;
  events: RunEvent[];
  done: boolean;
}

export interface Run extends SavedRun {
  startedAt: number;
  listeners: Set<(event: RunEvent) => void>;
}

/** On globalThis, because pages and API routes are bundled apart but share one process. */
const shared = globalThis as typeof globalThis & { setupCheckerRuns?: Map<string, Run> };
export const runs = (shared.setupCheckerRuns ??= new Map());

const fileOf = (id: string) => path.join(/* turbopackIgnore: true */ process.cwd(), ".runs", `${id}.json`);

export async function save({ plan, report, events, done }: Run): Promise<void> {
  const file = fileOf(plan.id);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ plan, report, events, done } satisfies SavedRun));
}

/** A running or finished run. Finished ones survive a restart of the server. */
export async function findRun(id: string): Promise<SavedRun | null> {
  const live = runs.get(id);
  if (live) return live;
  if (!/^[\da-f]{8}$/.test(id)) return null;
  try {
    return JSON.parse(await readFile(fileOf(id), "utf8"));
  } catch {
    return null;
  }
}
