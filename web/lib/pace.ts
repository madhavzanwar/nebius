import type { RunEvent } from "./run";

/** Seconds a failed test, or the end of the run, stays on screen before the next thing happens */
const HOLD = 2;
const SPEED = 6;
const SHORTEST = 0.15;
const LONGEST = 2;

/** `t` is a moment of the recorded run, `p` the moment at which the playback shows it. */
export interface Mark {
  t: number;
  p: number;
}

/**
 * Shortens long waits, such as an install of two minutes, and gives the moments that matter time to be seen.
 * The run's own clock and all durations stay the real ones.
 */
export function pace(events: RunEvent[]): Mark[] {
  const marks: Mark[] = [{ t: 0, p: 0 }];
  for (const { t, type } of events) {
    const last = marks[marks.length - 1];
    if (type === "log" || t <= last.t) continue;
    const turn = type === "fix.started" || type === "attempt.started" || type === "run.finished";
    marks.push({ t, p: last.p + (turn ? HOLD : Math.min(LONGEST, Math.max(SHORTEST, (t - last.t) / SPEED))) });
  }
  return marks;
}

function convert(marks: Mark[], value: number, from: "t" | "p", to: "t" | "p"): number {
  const i = marks.findIndex((m) => m[from] >= value);
  if (i === 0) return marks[0][to];
  if (i < 0) return marks[marks.length - 1][to];
  const [a, b] = [marks[i - 1], marks[i]];
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
}

export const toRecorded = (marks: Mark[], played: number): number => convert(marks, played, "p", "t");
export const toPlayed = (marks: Mark[], recorded: number): number => convert(marks, recorded, "t", "p");
