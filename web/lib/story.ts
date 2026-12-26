import type { Attempt, Finding, RunPlan, RunState } from "./run";

export const attemptName = (index: number): string => (index === 0 ? "Original guide" : `Fix ${index}`);

/** Why an attempt exists: the problems it answers, and the commands that are different from the attempt before. */
export interface Change {
  problems: Pick<Finding, "title" | "fix">[];
  removed: string[];
  added: string[];
}

/** The commands of each step, by its name. Null for a step that no machine got to. */
function commandsByStep(plan: RunPlan, attempt: Attempt, steps: RunState["steps"][number]): Map<string, string[] | null> {
  const result = new Map<string, string[] | null>();
  for (const { id, name } of steps) {
    const ran = plan.machines.map((m) => attempt[m.id]?.[id]?.log.filter((l) => l.level === "command").map((l) => l.text) ?? []);
    const longest = ran.reduce((a, b) => (b.length > a.length ? b : a), []);
    result.set(name, longest.length > 0 ? [...(result.get(name) ?? []), ...longest] : (result.get(name) ?? null));
  }
  return result;
}

export function changeBefore(plan: RunPlan, state: RunState, findings: Finding[], attempt: number): Change | null {
  if (attempt < 1 || !state.attempts[attempt]) return null;
  const before = commandsByStep(plan, state.attempts[attempt - 1], state.steps[attempt - 1]);
  const after = commandsByStep(plan, state.attempts[attempt], state.steps[attempt]);
  const removed: string[] = [];
  const added: string[] = [];
  for (const [name, commands] of before) if (commands && after.get(name) !== null) removed.push(...commands.filter((c) => !after.get(name)?.includes(c)));
  // A step that nobody got to before is not new, only seen for the first time.
  for (const [name, commands] of after) if (commands && before.get(name) !== null) added.push(...commands.filter((c) => !before.get(name)?.includes(c)));
  return {
    problems: findings.filter((f) => f.evidence.attempt === attempt - 1 && f.outcome !== "open").map(({ title, fix }) => ({ title, fix })),
    removed: [...new Set(removed.filter((c) => !added.includes(c)))],
    added: [...new Set(added.filter((c) => !removed.includes(c)))],
  };
}

/** Every one-line command of the run, so that sentences can set them apart. The longest come first. */
export const commandsOf = (state: RunState): string[] =>
  [...new Set(state.attempts.flatMap((a) => Object.values(a).flatMap((steps) => Object.values(steps).flatMap((c) => c.log))).flatMap((l) => (l.level === "command" && !l.text.includes("\n") && l.text.includes(" ") ? [l.text] : [])))].sort(
    (a, b) => b.length - a.length,
  );
