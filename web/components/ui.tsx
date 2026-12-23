import clsx from "clsx";
import { Check, Circle, CircleSlash, LoaderCircle, Minus, X } from "lucide-react";
import type { ComponentProps } from "react";
import type { StepStatus } from "@/lib/run";

type Variant = "primary" | "secondary" | "quiet";

export function buttonClass(variant: Variant = "secondary", className?: string) {
  return clsx(
    "inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-control px-3.5 font-medium whitespace-nowrap",
    "transition-colors pointer-coarse:h-11 [&_svg]:size-4",
    variant === "primary" && "bg-ink text-canvas hover:bg-ink/85 active:bg-ink/75",
    variant === "secondary" && "border border-line-strong text-ink hover:bg-raised active:bg-line",
    variant === "quiet" && "text-muted hover:bg-raised hover:text-ink active:bg-line",
    className,
  );
}

export function Button({ variant, className, ...props }: ComponentProps<"button"> & { variant?: Variant }) {
  return <button type="button" className={buttonClass(variant, className)} {...props} />;
}

export const statusText: Record<StepStatus, string> = {
  waiting: "Waiting",
  running: "Running",
  passed: "Passed",
  failed: "Failed",
  untested: "Not tested",
  skipped: "Skipped",
};

export const statusColor: Record<StepStatus, string> = {
  waiting: "text-faint",
  running: "text-run",
  passed: "text-pass",
  failed: "text-fail",
  untested: "text-info",
  skipped: "text-faint",
};

const icons = { waiting: Circle, running: LoaderCircle, passed: Check, failed: X, untested: CircleSlash, skipped: Minus };

export function StatusIcon({ status, className }: { status: StepStatus; className?: string }) {
  const Icon = icons[status];
  return (
    <Icon
      aria-hidden
      strokeWidth={status === "waiting" ? 1.5 : 2.5}
      className={clsx("size-4 shrink-0", statusColor[status], status === "running" && "animate-spin", className)}
    />
  );
}

export function RecordedTag() {
  return (
    <span className="rounded-control border border-line-strong px-1.5 text-caption text-muted">Recorded run</span>
  );
}
