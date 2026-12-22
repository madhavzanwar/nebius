"use client";

import clsx from "clsx";
import { ArrowRight, Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { type CellRef, countStatus, defaultCell, machineName, passCount, planOf, type RunEvent, type RunPlan, type RunState } from "@/lib/run";
import { useLive } from "@/lib/use-live";
import { usePlayback } from "@/lib/use-playback";
import { attemptName, resultTitle } from "./comparison";
import { LogViewer } from "./log-viewer";
import { Matrix } from "./matrix";
import { RunHeader } from "./run-header";
import { Button, buttonClass } from "./ui";

const SPEED = 12;

function progress(plan: RunPlan, state: RunState): string {
  const total = plan.machines.length;
  const attempt = state.phase === "finished" ? state.best! : state.attempts.length - 1;
  if (state.phase === "waiting" || attempt < 0) return "Preparing machines…";
  const passed = passCount(plan, state.attempts[attempt]);
  if (state.phase === "fixing") return `The ${attempt === 0 ? "original" : "fixed"} guide works on ${passed} of ${total} machines. Fixing it…`;
  if (state.phase === "finished") return resultTitle(plan, state.attempts[attempt], attempt === 0 ? "original" : "fixed");
  return `Testing the ${attempt === 0 ? "original" : "fixed"} guide on ${total} fresh machines…`;
}

interface ScreenProps {
  plan: RunPlan;
  events: RunEvent[];
  /** Opens the run at one attempt, and at one log if a cell is given */
  open?: { attempt: number; cell?: CellRef };
}

export function SampleRunScreen({ plan, events, open }: ScreenProps) {
  const { state, clock, ...playback } = usePlayback(plan, events, SPEED, open !== undefined);
  return <RunView plan={plan} state={state} clock={clock} open={open} playback={playback} />;
}

export function LiveRunScreen({ plan, events, open, done }: ScreenProps & { done: boolean }) {
  const { state, clock, lost } = useLive(plan, events, done);
  return <RunView plan={plan} state={state} clock={clock} open={open} lost={lost} />;
}

function RunView({
  plan,
  state,
  clock,
  open,
  playback,
  lost = false,
}: Omit<ScreenProps, "events"> & {
  state: RunState;
  clock: number;
  /** Only a recorded run can be paused, skipped and replayed */
  playback?: Pick<ReturnType<typeof usePlayback>, "paused" | "togglePause" | "skip" | "restart">;
  lost?: boolean;
}) {
  const [pickedAttempt, setPickedAttempt] = useState<number | null>(open?.attempt ?? null);
  const [pickedCell, setPickedCell] = useState<CellRef | null>(open?.cell ?? null);

  /** Keeps the choice in the URL, so refreshing or sharing opens the same log. */
  const pick = (nextAttempt: number | null, nextCell: CellRef | null) => {
    setPickedAttempt(nextAttempt);
    setPickedCell(nextCell);
    const query = nextAttempt === null ? "" : `?${new URLSearchParams({ attempt: String(nextAttempt), ...nextCell })}`;
    window.history.replaceState(null, "", window.location.pathname + query);
  };

  const index = Math.min(pickedAttempt ?? state.best ?? Infinity, Math.max(0, state.attempts.length - 1));
  const shown = planOf(plan, state, index);
  const attempt = state.attempts[index];
  const finished = state.phase === "finished";
  const message = progress(plan, state);
  const cell = attempt && (pickedCell && shown.steps.some((s) => s.id === pickedCell.step) ? pickedCell : defaultCell(shown, attempt));

  return (
    <main id="content" className="page grid gap-6 py-8">
      <RunHeader plan={plan} title={message}>
        {finished ? (
          <>
            {playback && (
              <Button
                variant="quiet"
                onClick={() => {
                  pick(null, null);
                  playback.restart();
                }}
              >
                <RotateCcw aria-hidden />
                Replay
              </Button>
            )}
            <Link href={`/runs/${plan.id}/report`} className={buttonClass("primary")}>
              View report
              <ArrowRight aria-hidden />
            </Link>
          </>
        ) : playback ? (
          <>
            <Button variant="quiet" onClick={playback.togglePause}>
              {playback.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
              {playback.paused ? "Resume" : "Pause"}
            </Button>
            <Button onClick={playback.skip}>
              <SkipForward aria-hidden />
              Skip to result
            </Button>
          </>
        ) : null}
      </RunHeader>
      <p className="sr-only" role="status">
        {message}
      </p>

      {attempt && cell && (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <div role="group" aria-label="Attempt" className="flex gap-1">
              {(plan.sample ? [0, 1] : state.attempts.map((_, i) => i)).map((i) => {
                const started = state.attempts[i];
                return (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={i === index}
                    disabled={!started}
                    onClick={() => pick(i, null)}
                    className={clsx(
                      "flex h-9 items-center gap-2 rounded-control px-3 font-medium transition-colors pointer-coarse:h-11",
                      i === index ? "bg-raised text-ink" : "text-muted enabled:hover:text-ink disabled:text-faint",
                    )}
                  >
                    {attemptName(i, state.attempts.length)}
                    <span className="font-mono text-code font-normal text-muted tabular-nums">
                      {started ? `${passCount(plan, started)}/${plan.machines.length}` : "–"}
                    </span>
                  </button>
                );
              })}
            </div>
            {!finished && plan.sample && <p className="text-caption text-muted">Scripted sample, {SPEED}× speed</p>}
            {lost && <p className="text-caption text-muted">Connection lost. Reconnecting…</p>}
          </div>

          <Matrix
            plan={shown}
            attempt={attempt}
            caption={`${attemptName(index, state.attempts.length)}: status of each step on each machine`}
            now={clock}
            selected={cell}
            onSelect={(ref) => pick(index, ref)}
          />

          <LogViewer
            key={`${index} ${cell.machine} ${cell.step}`}
            title={shown.steps.find((s) => s.id === cell.step)!.name}
            machine={machineName(plan.machines.find((m) => m.id === cell.machine)!)}
            cell={attempt[cell.machine][cell.step]}
          />
        </div>
      )}
    </main>
  );
}
