import { type Attempt, machineStatus, passCount, type RunPlan } from "@/lib/run";
import { MachineHead, ResultCell } from "./matrix";

/** One row per attempt, one column per machine: the before and after in one look. */
export function Comparison({ plan, attempts }: { plan: RunPlan; attempts: Attempt[] }) {
  return (
    <div className="overflow-hidden rounded-box border border-line bg-surface">
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">Result on each machine, before and after the fix</caption>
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
              {plan.machines.map((m) => (
                <ResultCell key={m.id} status={machineStatus(attempt, m.id)} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const attemptName = (index: number): string => (index === 0 ? "Original guide" : "Fixed guide");
