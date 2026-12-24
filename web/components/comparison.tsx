import { type Attempt, countStatus, defaultCell, formatDuration, machineName, machineStatus, passCount, type RunEvent, type RunPlan, type RunState, replay } from "@/lib/run";
import { attemptName } from "@/lib/story";
import { MachineHead, ResultCell } from "./matrix";

/** One row per attempt, one column per machine: the before and after in one look. Each result opens its log. */
export function Comparison({ plan, state }: { plan: RunPlan; state: RunState }) {
  const { attempts, steps } = state;
  return (
    <div className="overflow-hidden rounded-box border border-line bg-surface">
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">Result on each machine</caption>
        <colgroup>
          <col className="w-[34%] sm:w-[28%]" />
          {plan.machines.map((m) => (
            <col key={m.id} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="px-3 py-2.5 align-top text-caption font-normal text-muted sm:px-4">
              Machine
            </th>
            {plan.machines.map((m) => (
              <MachineHead key={m.id} machine={m} />
            ))}
          </tr>
        </thead>
        <tbody>
          {attempts.map((attempt, i) => (
            <tr key={i} className="border-t border-line">
              <th scope="row" className="px-3 py-3 font-medium sm:px-4">
                {attemptName(i)}
                <span className="block text-caption font-normal text-muted">
                  {passCount(plan, attempt)} of {plan.machines.length} work
                </span>
              </th>
              {plan.machines.map((m) => {
                const status = machineStatus(attempt, m.id);
                const { step } = defaultCell({ ...plan, machines: [m], steps: steps[i] }, attempt);
                const name = steps[i].find((s) => s.id === step)?.name;
                const seconds = Object.values(attempt[m.id]).reduce((sum, c) => sum + (c.endedAt ?? 0) - (c.startedAt ?? 0), 0);
                return (
                  <ResultCell
                    key={m.id}
                    status={status}
                    detail={status === "passed" ? `in ${formatDuration(seconds)}` : status === "failed" || status === "untested" ? `at ${name}` : undefined}
                    link={{
                      href: `/runs/${plan.id}?${new URLSearchParams({ attempt: String(i), machine: m.id, step })}`,
                      label: `Open the log of ${attemptName(i)} on ${machineName(m)}`,
                    }}
                  />
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "The original guide works on 1 of 2 machines", plus what we could not find out. */
export function resultTitle(plan: RunPlan, attempt: Attempt, index: number): string {
  const guide = index === 0 ? "The original guide" : attemptName(index);
  const total = plan.machines.length;
  const untested = countStatus(plan, attempt, "untested");
  if (untested === total) return `${guide} could not be tested to the end`;
  const result = `${guide} works on ${passCount(plan, attempt)} of ${total} machines`;
  return untested > 0 ? `${result}, ${untested} not tested` : result;
}

/** One sentence about a run, for search results and shared links. */
export function resultLine({ plan, events, done }: { plan: RunPlan; events: RunEvent[]; done: boolean }): string {
  const { attempts, best } = replay(plan, events);
  if (!done || best === null || !attempts[best]) return `The setup guide of ${plan.repo} is being tested on ${plan.machines.length} fresh machines.`;
  return best === 0 ? `${resultTitle(plan, attempts[0], 0)}.` : `${resultTitle(plan, attempts[0], 0)}. ${resultTitle(plan, attempts[best], best)}.`;
}
