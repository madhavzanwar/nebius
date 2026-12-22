import clsx from "clsx";
import {
  type Attempt,
  type Cell,
  type CellRef,
  formatDuration,
  type Machine,
  machineName,
  machineStatus,
  type RunPlan,
  type StepStatus,
} from "@/lib/run";
import { StatusIcon, statusColor, statusText } from "./ui";

export function MachineHead({ machine }: { machine: Machine }) {
  return (
    <th scope="col" className="border-l border-line px-1 py-2.5 text-center align-top font-medium sm:px-3 sm:text-left">
      <span className="block font-mono text-code whitespace-nowrap">
        <span className="max-sm:sr-only">Python </span>
        {machine.python}
      </span>
      <span className="block text-caption font-normal text-muted">{machine.gpu ? "GPU" : "CPU"}</span>
    </th>
  );
}

const resultText: Record<StepStatus, string> = {
  waiting: "Waiting",
  running: "Testing",
  passed: "Works",
  failed: "Broken",
  untested: "Not tested",
  skipped: "Skipped",
};

export function ResultCell({ status }: { status: StepStatus }) {
  return (
    <td
      className={clsx(
        "border-l border-line px-1 py-3 font-medium transition-colors duration-200 sm:px-3",
        status === "passed" && "bg-pass/12",
        status === "failed" && "bg-fail/12",
        statusColor[status],
      )}
    >
      <span className="flex items-center justify-center gap-2 sm:justify-start">
        <StatusIcon status={status} className="max-sm:hidden" />
        <span className="max-sm:text-caption">{resultText[status]}</span>
      </span>
    </td>
  );
}

function StepCell({ cell, now }: { cell: Cell; now: number }) {
  const label =
    cell.status === "passed" || cell.status === "running"
      ? formatDuration((cell.endedAt ?? now) - (cell.startedAt ?? now))
      : statusText[cell.status];
  return (
    <>
      <StatusIcon status={cell.status} />
      <span
        className={clsx(
          "max-sm:hidden",
          cell.status === "failed" ? "font-medium text-fail" : cell.status === "waiting" ? "text-faint" : "text-muted",
          (cell.status === "passed" || cell.status === "running") && "font-mono text-code tabular-nums",
        )}
      >
        {label}
      </span>
    </>
  );
}

/** Steps down the side, machines across the top. Pass onSelect to make cells open their log. */
export function Matrix({
  plan,
  attempt,
  caption,
  now = 0,
  selected,
  onSelect,
}: {
  plan: RunPlan;
  attempt: Attempt;
  caption: string;
  now?: number;
  selected?: CellRef;
  onSelect?: (ref: CellRef) => void;
}) {
  return (
    <div className="overflow-hidden rounded-box border border-line bg-surface">
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col className="w-[38%] sm:w-[28%]" />
          {plan.machines.map((m) => (
            <col key={m.id} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="px-3 py-2.5 align-top text-caption font-normal text-muted sm:px-4">
              Step
            </th>
            {plan.machines.map((m) => (
              <MachineHead key={m.id} machine={m} />
            ))}
          </tr>
        </thead>
        <tbody>
          {plan.steps.map((step) => (
            <tr key={step.id} className="border-t border-line">
              <th scope="row" className="px-3 py-2 font-normal wrap-anywhere max-sm:text-caption sm:px-4">
                {step.name}
              </th>
              {plan.machines.map((machine) => {
                const cell = attempt[machine.id][step.id];
                const isSelected = selected?.machine === machine.id && selected.step === step.id;
                const layout = "flex h-10 w-full items-center justify-center gap-2 sm:justify-start sm:px-3";
                const openable = onSelect && cell.log.length > 0;
                return (
                  <td
                    key={machine.id}
                    className={clsx(
                      "border-l border-line p-0 transition-colors duration-200",
                      cell.status === "failed" && "bg-fail/12",
                    )}
                  >
                    {openable ? (
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={`${step.name}, ${machineName(machine)}: ${statusText[cell.status]}. Show log`}
                        onClick={() => onSelect({ machine: machine.id, step: step.id })}
                        className={clsx(
                          layout,
                          "transition-colors -outline-offset-2 focus-visible:-outline-offset-2",
                          isSelected && "inset-ring-2",
                          isSelected && (cell.status === "failed" ? "inset-ring-fail" : "bg-raised inset-ring-muted"),
                          !isSelected && (cell.status === "failed" ? "hover:bg-fail/12" : "hover:bg-raised"),
                        )}
                      >
                        <StepCell cell={cell} now={now} />
                      </button>
                    ) : (
                      <span className={layout}>
                        <StepCell cell={cell} now={now} />
                        <span className="sr-only sm:hidden">{statusText[cell.status]}</span>
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-line">
            <th scope="row" className="px-3 py-3 font-medium sm:px-4">
              Result
            </th>
            {plan.machines.map((m) => (
              <ResultCell key={m.id} status={machineStatus(attempt, m.id)} />
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
