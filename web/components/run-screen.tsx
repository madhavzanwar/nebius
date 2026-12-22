"use client";

import clsx from "clsx";
import { ArrowRight, RotateCcw, SkipForward } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { type CellRef, defaultCell, machineName, passCount, type RunEvent, type RunPlan, type RunState } from "@/lib/run";
import { usePlayback } from "@/lib/use-playback";
import { attemptName } from "./comparison";
import { LogViewer } from "./log-viewer";
import { Matrix } from "./matrix";
import { RunHeader } from "./run-header";
import { Button, buttonClass } from "./ui";

const SPEED = 12;

function progress(plan: RunPlan, state: RunState): string {
  const total = plan.machines.length;
  const attempt = state.attempts.length - 1;
  if (state.phase === "waiting" || attempt < 0) return "Preparing machines";
  const passed = passCount(plan, state.attempts[attempt]);
  if (state.phase === "fixing") return `The original guide works on ${passed} of ${total} machines. Fixing it`;
  if (state.phase === "finished") return `The ${attempt === 0 ? "original" : "fixed"} guide works on ${passed} of ${total} machines`;
  return `Testing the ${attempt === 0 ? "original" : "fixed"} guide on ${total} fresh machines`;
}

export function RunScreen({
  plan,
  events,
  open,
}: {
  plan: RunPlan;
  events: RunEvent[];
  /** Opens the finished run at one log, for links from the report */
  open?: CellRef & { attempt: number };
}) {
  const { state, clock, skip, restart } = usePlayback(plan, events, SPEED, open !== undefined);
  const [pickedAttempt, setPickedAttempt] = useState<number | null>(open?.attempt ?? null);
  const [pickedCell, setPickedCell] = useState<CellRef | null>(open ?? null);

  const index = Math.min(pickedAttempt ?? Infinity, Math.max(0, state.attempts.length - 1));
  const attempt = state.attempts[index];
  const finished = state.phase === "finished";
  const message = progress(plan, state);
  const cell = attempt && (pickedCell ?? defaultCell(plan, attempt));

  return (
    <main className="page grid gap-6 py-8">
      <RunHeader plan={plan} title={message}>
        {finished ? (
          <>
            <Button
              variant="quiet"
              onClick={() => {
                setPickedAttempt(null);
                setPickedCell(null);
                restart();
              }}
            >
              <RotateCcw aria-hidden />
              Replay
            </Button>
            <Link href={`/runs/${plan.id}/report`} className={buttonClass("primary")}>
              View report
              <ArrowRight aria-hidden />
            </Link>
          </>
        ) : (
          <Button onClick={skip}>
            <SkipForward aria-hidden />
            Skip to result
          </Button>
        )}
      </RunHeader>
      <p className="sr-only" role="status">
        {message}
      </p>

      {attempt && cell && (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <div role="group" aria-label="Attempt" className="flex gap-1">
              {[0, 1].map((i) => {
                const started = state.attempts[i];
                return (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={i === index}
                    disabled={!started}
                    onClick={() => {
                      setPickedAttempt(i);
                      setPickedCell(null);
                    }}
                    className={clsx(
                      "flex h-9 items-center gap-2 rounded-control px-3 font-medium transition-colors pointer-coarse:h-11",
                      i === index ? "bg-raised text-ink" : "text-muted enabled:hover:text-ink disabled:text-faint",
                    )}
                  >
                    {attemptName(i)}
                    <span className="font-mono text-code font-normal text-muted tabular-nums">
                      {started ? `${passCount(plan, started)}/${plan.machines.length}` : "–"}
                    </span>
                  </button>
                );
              })}
            </div>
            {!finished && plan.sample && <p className="text-caption text-muted">Scripted sample, {SPEED}× speed</p>}
          </div>

          <Matrix
            plan={plan}
            attempt={attempt}
            caption={`${attemptName(index)}: status of each step on each machine`}
            now={clock}
            selected={cell}
            onSelect={(ref) => {
              setPickedAttempt(index);
              setPickedCell(ref);
            }}
          />

          <LogViewer
            key={`${index} ${cell.machine} ${cell.step}`}
            title={plan.steps.find((s) => s.id === cell.step)!.name}
            machine={machineName(plan.machines.find((m) => m.id === cell.machine)!)}
            cell={attempt[cell.machine][cell.step]}
          />
        </div>
      )}
    </main>
  );
}
