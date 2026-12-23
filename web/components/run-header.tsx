import type { ReactNode } from "react";
import { EXAMPLE_ID, type RunPlan } from "@/lib/run";
import { RecordedTag } from "./ui";

export function RunHeader({ plan, title, children }: { plan: RunPlan; title: string; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
          <span translate="no" className="font-mono text-code break-all">{plan.repo}</span>
          <span className="font-mono text-code text-faint">{plan.commit}</span>
          {plan.id === EXAMPLE_ID && <RecordedTag />}
        </p>
        <h1 className="mt-1.5 text-title font-semibold tracking-[-0.01em]">{title}</h1>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}
