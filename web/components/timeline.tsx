"use client";

import clsx from "clsx";
import { type Cell, formatDuration, machineName, type RunPlan, type RunState, statusText } from "@/lib/run";
import { attemptName } from "@/lib/story";

const fill: Partial<Record<Cell["status"], string>> = {
  passed: "bg-pass/45",
  failed: "bg-fail",
  untested: "bg-info",
  running: "bg-run/70",
};

/**
 * The run on its real clock, one lane per machine and one bar per step. A recorded run can be moved to any moment.
 * A live run has no known end, so its lanes always fill the width.
 */
export function Timeline({
  plan,
  state,
  clock,
  end,
  onSeek,
}: {
  plan: RunPlan;
  /** Everything the lanes can show. For a recorded run that is the whole run. */
  state: RunState;
  clock: number;
  end: number;
  onSeek?: (t: number) => void;
}) {
  const total = Math.max(end, 1);
  const at = (t: number) => `${(Math.min(t, total) / total) * 100}%`;
  const starts = state.attempts.map((attempt) =>
    Math.min(...plan.machines.flatMap((m) => Object.values(attempt[m.id]).map((c) => c.startedAt ?? Infinity))),
  );
  const current = Math.max(0, starts.findLastIndex((t) => t <= clock));
  const spoken = `${formatDuration(clock)} of ${formatDuration(end)}, ${attemptName(current)}`;

  const lanes = (played: boolean) =>
    plan.machines.map((machine) => (
      <div key={machine.id} className="relative h-4">
        {state.attempts.flatMap((attempt, i) =>
          state.steps[i].map(({ id, name }) => {
            const { status, startedAt, endedAt } = attempt[machine.id][id];
            if (startedAt === undefined) return null;
            const until = endedAt ?? clock;
            return (
              <span
                key={`${i} ${id}`}
                title={played ? undefined : `${name}: ${statusText[status]}`}
                className={clsx("absolute inset-y-0 min-w-[3px] rounded-[2px] border-r border-surface", played ? fill[status] : "bg-line")}
                style={{ left: at(startedAt), width: at(until - startedAt) }}
              />
            );
          }),
        )}
      </div>
    ));

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-box border border-line bg-surface px-3 py-3 sm:px-4">
      <p className="text-caption text-muted">Time</p>
      <div aria-hidden className="relative h-[18px] text-caption text-muted">
        {starts.map((t, i) =>
          Number.isFinite(t) ? (
            <span key={i} className={clsx("absolute whitespace-nowrap max-sm:hidden", i === current && "text-ink")} style={t / total > 0.9 ? { right: 0 } : { left: at(t) }}>
              {attemptName(i)}
            </span>
          ) : null,
        )}
        <span className="sm:hidden">{attemptName(current)}</span>
      </div>

      <div aria-hidden className="grid gap-1 font-mono text-caption text-muted">
        {plan.machines.map((m) => (
          <span key={m.id} className="block h-4 leading-4">
            {m.python}
          </span>
        ))}
      </div>
      <div className={clsx("relative rounded-[2px]", onSeek && "has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-info")}>
        <div aria-hidden className="grid gap-1">
          {lanes(false)}
        </div>
        <div aria-hidden className="absolute inset-0 grid gap-1" style={{ clipPath: `inset(0 ${100 - (Math.min(clock, total) / total) * 100}% 0 0)` }}>
          {lanes(true)}
        </div>
        <span aria-hidden className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-ink" style={{ left: at(clock) }} />
        {onSeek && (
          <input
            type="range"
            min={0}
            max={Math.ceil(end)}
            step={1}
            value={Math.round(clock)}
            aria-label="Moment of the run"
            aria-valuetext={spoken}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="scrub absolute -inset-y-2 left-0 w-full"
          />
        )}
      </div>

      <span aria-hidden />
      <p className="flex justify-between font-mono text-caption text-muted tabular-nums">
        <span>
          <span className="sr-only">Time so far: </span>
          {formatDuration(clock)}
        </span>
        {onSeek && (
          <span>
            <span className="sr-only">Length of the run: </span>
            {formatDuration(end)}
          </span>
        )}
      </p>
      {!onSeek && <span className="sr-only">{plan.machines.map(machineName).join(" and ")}</span>}
    </div>
  );
}
