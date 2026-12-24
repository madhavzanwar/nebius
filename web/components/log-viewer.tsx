"use client";

import clsx from "clsx";
import { useEffect, useRef } from "react";
import { type Cell, type LogLevel, statusText } from "@/lib/run";
import { CopyButton } from "./copy-button";
import { StatusIcon, statusColor } from "./ui";

const lineColor: Record<LogLevel, string> = {
  command: "text-ink font-medium",
  output: "text-muted",
  error: "text-fail",
  success: "text-pass",
};

/** Give it a key per cell, so scrolling starts fresh for each log. */
export function LogViewer({ title, machine, cell, proofs = [], onRead }: { onRead?: () => void; title: string; machine: string; cell: Cell; /** What the report quotes from this log */ proofs?: string[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const proof = useRef<HTMLLIElement>(null);
  const isProof = (text: string) => proofs.some((p) => text.includes(p));
  const proofLine = cell.log.findLastIndex((l) => l.level !== "command" && isProof(l.text));
  // Every failed log marks at least one line, also when no line looks like an error.
  const marked = proofLine < 0 && cell.status === "failed" && !cell.log.some((l) => l.level === "error") ? cell.log.length - 1 : proofLine;
  const atBottom = useRef(true);

  useEffect(() => {
    const el = scroller.current;
    if (!el || !atBottom.current) return;
    el.scrollTop = proof.current ? proof.current.offsetTop - el.clientHeight / 2 : el.scrollHeight;
  }, [cell.log.length, marked]);

  return (
    <section aria-label={`Log: ${title}, ${machine}`} onFocus={onRead} className="overflow-hidden rounded-box border border-line">
      <header className="flex items-center gap-x-3 border-b border-line bg-surface py-1.5 pr-1.5 pl-4">
        <StatusIcon status={cell.status} />
        <h2 className="min-w-0 font-medium max-sm:leading-tight">
          {title}
          <span className="block text-caption font-normal text-muted sm:ml-3 sm:inline">{machine}</span>
        </h2>
        <p className={clsx("text-caption max-sm:sr-only", statusColor[cell.status])}>{statusText[cell.status]}</p>
        <CopyButton
          text={cell.log.map((l) => l.text).join("\n")}
          label="Copy log"
          variant="quiet"
          className="ml-auto"
          disabled={cell.log.length === 0}
        />
      </header>
      <div
        ref={scroller}
        tabIndex={0}
        role="group"
        aria-label="Log lines"
        translate="no"
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="relative h-52 overflow-auto bg-inset py-3 font-mono text-code -outline-offset-2 focus-visible:-outline-offset-2"
      >
        {cell.log.length === 0 ? (
          <p className="px-4 text-faint">
            {cell.status === "skipped" ? "Skipped, because an earlier step failed." : "Nothing yet."}
          </p>
        ) : (
          <ol className="w-max min-w-full">
            {cell.log.map((line, i) => (
              <li
                key={i}
                ref={i === marked ? proof : undefined}
                className={clsx("flex pr-4", i === marked ? (cell.status === "untested" ? "bg-info/12" : "bg-fail/24") : line.level === "error" && "bg-fail/12")}
              >
                <span aria-hidden className="w-12 shrink-0 pr-4 text-right text-faint select-none">
                  {i + 1}
                </span>
                <span className={clsx("whitespace-pre", i === marked ? "text-ink" : lineColor[line.level])}>
                  {line.level === "command" && <span className="text-faint select-none">$ </span>}
                  {line.text}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
