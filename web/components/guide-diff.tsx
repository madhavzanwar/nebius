import clsx from "clsx";
import { Fragment } from "react";
import { type DiffLine, diffLines, toHunks } from "@/lib/diff";

const sign = { same: " ", removed: "-", added: "+" };
const spoken = { same: "", removed: "Removed: ", added: "Added: " };

function Text({ line }: { line: DiffLine }) {
  if (!line.changed) return line.text;
  const [start, end] = line.changed;
  return (
    <>
      {line.text.slice(0, start)}
      <span className={clsx("rounded-[3px]", line.kind === "added" ? "bg-pass/38" : "bg-fail/38")}>
        {line.text.slice(start, end)}
      </span>
      {line.text.slice(end)}
    </>
  );
}

export function GuideDiff({ path, before, after }: { path: string; before: string; after: string }) {
  const lines = diffLines(before.replace(/\n$/, ""), after.replace(/\n$/, ""));
  const count = (kind: DiffLine["kind"]) => lines.filter((l) => l.kind === kind).length;
  return (
    <div className="overflow-hidden rounded-box border border-line">
      <div className="flex items-center gap-3 border-b border-line bg-surface px-4 py-2.5">
        <span className="min-w-0 truncate font-mono text-code">{path}</span>
        <span className="ml-auto font-mono text-code text-pass">
          +{count("added")}
          <span className="sr-only"> lines added</span>
        </span>
        <span className="font-mono text-code text-fail">
          −{count("removed")}
          <span className="sr-only"> lines removed</span>
        </span>
      </div>
      <div
        tabIndex={0}
        role="group"
        aria-label={`Changes to ${path}`}
        translate="no"
        className="overflow-x-auto bg-inset py-2 font-mono text-code -outline-offset-2 focus-visible:-outline-offset-2"
      >
        <ol className="w-max min-w-full">
          {toHunks(lines).map((hunk, h) => (
            <Fragment key={h}>
              {h > 0 && (
                <li className="my-2 border-y border-line bg-surface py-0.5 pl-4 text-faint">
                  <span aria-hidden>⋯</span>
                  <span className="sr-only">Unchanged lines left out</span>
                </li>
              )}
              {hunk.map((line, i) => (
                <li
                  key={i}
                  className={clsx("flex", line.kind === "added" && "bg-pass/12", line.kind === "removed" && "bg-fail/12")}
                >
                  {[line.oldNumber, line.newNumber].map((n, column) => (
                    <span
                      key={column}
                      aria-hidden
                      className={clsx(
                        "w-10 shrink-0 pr-2.5 text-right select-none",
                        line.kind === "added" ? "bg-pass/24" : line.kind === "removed" ? "bg-fail/24" : "text-faint",
                        column === 0 && "max-sm:hidden",
                      )}
                    >
                      {n}
                    </span>
                  ))}
                  <span aria-hidden className="w-7 shrink-0 text-center text-muted select-none">
                    {sign[line.kind]}
                  </span>
                  <span className={clsx("pr-4 whitespace-pre", line.kind === "same" && "text-muted")}>
                    <span className="sr-only select-none">{spoken[line.kind]}</span>
                    <Text line={line} />
                  </span>
                </li>
              ))}
            </Fragment>
          ))}
        </ol>
      </div>
    </div>
  );
}
