"use client";

import { Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type CellRef,
  defaultCell,
  machineName,
  machineStatus,
  openFrom,
  passCount,
  planOf,
  replay,
  type RunEvent,
  type RunPlan,
  type RunReport,
  type RunState,
} from "@/lib/run";
import { attemptName, changeBefore, commandsOf } from "@/lib/story";
import { type Connection, useLive } from "@/lib/use-live";
import { usePlayback } from "@/lib/use-playback";
import { AttemptTabs } from "./attempt-tabs";
import { ChangeStrip } from "./change-strip";
import { resultTitle } from "./comparison";
import { LinkArrow } from "./link-arrow";
import { LogViewer } from "./log-viewer";
import { Matrix } from "./matrix";
import { RunHeader } from "./run-header";
import { Timeline } from "./timeline";
import { Button, buttonClass } from "./ui";

/** What happens now, or for a finished run the result of the attempt on screen. */
function progress(plan: RunPlan, state: RunState, shown: number): string {
  if (state.phase === "finished" && state.attempts[shown]) return resultTitle(plan, state.attempts[shown], shown);
  const index = state.attempts.length - 1;
  if (index < 0) return "Preparing machines…";
  const attempt = state.attempts[index];
  const ended = plan.machines.every((m) => !["waiting", "running"].includes(machineStatus(attempt, m.id)));
  if (ended && passCount(plan, attempt) === plan.machines.length) return `${resultTitle(plan, attempt, index)}. Writing the report…`;
  if (ended || state.phase === "fixing") return `${resultTitle(plan, attempt, index)}. Looking for a fix…`;
  return `Testing ${index === 0 ? "the original guide" : `fix ${index}`} on ${plan.machines.length} fresh machines…`;
}

interface ScreenProps {
  plan: RunPlan;
  events: RunEvent[];
  /** A live run has it only at the end */
  report?: RunReport;
}

export function RecordedRunScreen({ plan, events, report }: ScreenProps) {
  const whole = useMemo(() => replay(plan, events), [plan, events]);
  const { state, clock, ...playback } = usePlayback(plan, events, openFrom(useSearchParams(), plan, whole) !== null);
  return <RunView plan={plan} state={state} whole={whole} clock={clock} report={report} playback={playback} />;
}

export function LiveRunScreen({ plan, events, report, done }: ScreenProps & { done: boolean }) {
  const { state, clock, connection } = useLive(plan, events, done);
  const router = useRouter();
  // The report exists once the run has ended, so ask the server for it.
  const missing = state.phase === "finished" && !report;
  useEffect(() => {
    if (missing) router.refresh();
  }, [missing, router]);
  return <RunView plan={plan} state={state} whole={state} clock={clock} report={report} connection={connection} />;
}

function RunView({
  plan,
  state,
  whole,
  clock,
  report,
  playback,
  connection = "open",
}: Omit<ScreenProps, "events"> & {
  state: RunState;
  /** The run as far as it is known: all of a recorded run, also what the playback has not reached */
  whole: RunState;
  clock: number;
  /** Only a recorded run can be paused, moved and replayed */
  playback?: Omit<ReturnType<typeof usePlayback>, "state" | "clock">;
  connection?: Connection;
}) {
  const params = useSearchParams();
  const query = params.toString();
  const [open] = useState(() => openFrom(params, plan, whole));
  const [pickedAttempt, setPickedAttempt] = useState<number | null>(open?.attempt ?? null);
  const [pickedCell, setPickedCell] = useState<CellRef | null>(open?.cell ?? null);
  const reportLink = useRef<HTMLAnchorElement>(null);
  const pauseButton = useRef<HTMLButtonElement>(null);
  /** Set when a button is about to disappear under the keyboard focus */
  const moveFocus = useRef(false);

  /** The query this screen wrote itself, or already follows */
  const written = useRef(query);
  const write = (nextAttempt: number | null, nextCell: CellRef | null) => {
    written.current = nextAttempt === null ? "" : new URLSearchParams({ attempt: String(nextAttempt), ...nextCell }).toString();
    window.history.replaceState(null, "", window.location.pathname + (written.current && `?${written.current}`));
  };
  /** Keeps the choice in the URL, so refreshing or sharing opens the same log. */
  const pick = (nextAttempt: number | null, nextCell: CellRef | null) => {
    setPickedAttempt(nextAttempt);
    setPickedCell(nextCell);
    write(nextAttempt, nextCell);
  };

  const index = Math.min(pickedAttempt ?? state.best ?? Infinity, Math.max(0, state.attempts.length - 1));
  const shown = planOf(plan, state, index);
  const attempt = state.attempts[index];
  const finished = state.phase === "finished";
  const message = progress(plan, state, index);
  const cell = attempt && (pickedCell && shown.steps.some((s) => s.id === pickedCell.step) ? pickedCell : defaultCell(shown, attempt));
  const change = useMemo(() => (report ? changeBefore(plan, whole, report.findings, index) : null), [plan, whole, report, index]);
  const commands = useMemo(() => (report ? commandsOf(whole) : []), [whole, report]);

  // A link to this page, such as "Example run", starts it over.
  const restart = playback?.restart;
  useEffect(() => {
    if (query === written.current) return;
    written.current = query;
    if (query !== "") return;
    setPickedAttempt(null);
    setPickedCell(null);
    restart?.();
  }, [query, restart]);

  // After the end, a refresh or Back opens the result and does not play it all again.
  const recorded = playback !== undefined;
  const best = state.best;
  useEffect(() => {
    if (recorded && finished && best !== null && written.current === "") write(best, null);
  }, [recorded, finished, best]);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (finished ? reportLink : pauseButton).current?.focus();
  }, [finished]);

  return (
    <main id="content" data-paused={playback?.paused && !finished ? "" : undefined} className="page grid grid-cols-[minmax(0,1fr)] gap-6 py-8">
      <RunHeader plan={plan} title={message}>
        {finished ? (
          <>
            {playback && (
              <Button
                variant="quiet"
                onClick={() => {
                  moveFocus.current = true;
                  pick(null, null);
                  playback.restart();
                }}
              >
                <RotateCcw aria-hidden />
                Replay
              </Button>
            )}
            <Link ref={reportLink} href={`/runs/${plan.id}/report`} className={buttonClass("primary")}>
              View report
              <LinkArrow />
            </Link>
          </>
        ) : playback ? (
          <>
            <Button ref={pauseButton} variant="quiet" onClick={playback.togglePause}>
              {playback.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
              {playback.paused ? "Resume" : "Pause"}
            </Button>
            <Button
              onClick={() => {
                moveFocus.current = true;
                playback.skip();
              }}
            >
              <SkipForward aria-hidden />
              Skip to result
            </Button>
          </>
        ) : null}
      </RunHeader>
      <p className="sr-only" role="status">
        {message}
      </p>
      <div role="status" className="empty:hidden">
        {connection === "lost" && !finished && <p className="text-muted">Connection lost. Reconnecting…</p>}
        {connection === "gone" && !finished && (
          <p className="flex flex-wrap items-center gap-3">
            <span>This run is no longer available on the server, so nothing new will appear here.</span>
            <Link href="/" className={buttonClass()}>
              Test again
            </Link>
          </p>
        )}
      </div>

      {attempt && cell && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Timeline
            plan={plan}
            state={whole}
            clock={clock}
            end={playback?.end ?? clock}
            onSeek={
              playback &&
              ((t) => {
                if (pickedAttempt !== null) pick(null, null);
                playback.seek(t);
              })
            }
          />
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <AttemptTabs working={state.attempts.map((a) => passCount(plan, a))} machines={plan.machines.length} selected={index} onSelect={(i) => pick(i, null)} />
            <p className="text-caption text-muted">
              {finished || !playback ? "Select a step to read its log" : playback.paused ? "Paused. Select a step to read its log" : "Recorded run, long waits shortened"}
            </p>
          </div>

          {change && <ChangeStrip key={`change ${index}`} name={attemptName(index)} change={change} commands={commands} />}

          <Matrix
            key={index}
            plan={shown}
            attempt={attempt}
            caption={`${attemptName(index)}: status of each step on each machine`}
            now={clock}
            selected={cell}
            onSelect={(ref) => pick(index, ref)}
          />

          <LogViewer
            // Someone who reads this log keeps it, also when the run moves on.
            onRead={() => {
              if (finished || pickedCell) return;
              setPickedAttempt(index);
              setPickedCell(cell);
            }}
            key={`${index} ${cell.machine} ${cell.step}`}
            title={shown.steps.find((s) => s.id === cell.step)!.name}
            machine={machineName(plan.machines.find((m) => m.id === cell.machine)!)}
            cell={attempt[cell.machine][cell.step]}
            proofs={report?.findings.filter((f) => f.evidence.attempt === index && f.evidence.step === cell.step && f.machines.includes(cell.machine)).map((f) => f.evidence.text)}
          />
        </div>
      )}
    </main>
  );
}
