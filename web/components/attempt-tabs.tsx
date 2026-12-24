import clsx from "clsx";
import { attemptName } from "@/lib/story";

/** The original guide and every fix, each with the number of machines it works on. */
export function AttemptTabs({
  working,
  machines,
  selected,
  onSelect,
  filling,
}: {
  /** Working machines per attempt */
  working: number[];
  machines: number;
  selected: number;
  onSelect: (index: number) => void;
  /** Milliseconds until the next one opens by itself */
  filling?: number;
}) {
  return (
    <div role="group" aria-label="Attempt" className="-mx-1 flex max-w-full gap-1 overflow-x-auto p-1">
      {working.map((count, i) => (
        <button
          key={i}
          type="button"
          aria-pressed={i === selected}
          onClick={() => onSelect(i)}
          className={clsx(
            "relative flex h-9 shrink-0 items-center gap-2 overflow-hidden rounded-control px-3 font-medium transition-colors pointer-coarse:h-11",
            i === selected ? "bg-raised text-ink inset-ring inset-ring-line-strong forced-colors:outline-2" : "text-muted hover:text-ink",
          )}
        >
          {attemptName(i)}
          <span className="font-mono text-code font-normal text-muted tabular-nums">
            {count}/{machines}
            <span className="sr-only"> machines work</span>
          </span>
          {filling && i === selected && (
            <span aria-hidden className="fill absolute inset-x-0 bottom-0 h-0.5 origin-left bg-muted" style={{ animationDuration: `${filling}ms` }} />
          )}
        </button>
      ))}
    </div>
  );
}
