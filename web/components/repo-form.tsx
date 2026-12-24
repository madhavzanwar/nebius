"use client";

import clsx from "clsx";
import { Check, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { parseRepo } from "@/lib/repo";
import { Button } from "./ui";

const EXAMPLES = ["openai/gpt-2", "karpathy/minbpe", "tkipf/pygcn"];

/** Longer than the server needs for the slowest project */
const LONGEST_START_MS = 180_000;

type State = { kind: "ready" } | { kind: "starting" } | { kind: "invalid" | "failed"; message: string };

export function RepoForm() {
  const [state, setState] = useState<State>({ kind: "ready" });
  const [link, setLink] = useState("");
  const project = parseRepo(link);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const invalid = state.kind === "invalid";
  const starting = state.kind === "starting";

  async function start(link: string) {
    setState({ kind: "starting" });
    try {
      const response = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repo: link }),
        signal: AbortSignal.timeout(LONGEST_START_MS),
      });
      const body = await response.json().catch(() => null);
      if (response.ok && body?.id) router.push(`/runs/${body.id}`);
      else setState({ kind: "failed", message: body?.error ?? "The server could not start this test. Try again in a minute." });
    } catch (error) {
      const slow = error instanceof DOMException && error.name === "TimeoutError";
      setState({
        kind: "failed",
        message: slow ? "This project took too long to read. Try again in a minute." : "The server did not answer. Check your connection and try again.",
      });
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (starting) return;
        if (project) return void start(link);
        setState({ kind: "invalid", message: "That is not a GitHub project link. Paste one like github.com/owner/project." });
        input.current!.focus();
      }}
    >
      <label htmlFor="repo" className="font-medium">
        GitHub project link
      </label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <input
          ref={input}
          id="repo"
          name="repo"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="github.com/owner/project…"
          aria-invalid={invalid}
          aria-describedby="repo-message"
          readOnly={starting}
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            setState({ kind: "ready" });
          }}
          className={clsx(
            "h-11 min-w-0 rounded-control border bg-surface px-3.5 font-mono text-field placeholder:text-faint sm:flex-1 sm:text-body",
            invalid ? "border-fail" : "border-line-strong",
          )}
        />
        <Button type="submit" variant="primary" aria-disabled={starting} className="h-11 px-5 aria-disabled:cursor-progress aria-disabled:opacity-60">
          {starting && <LoaderCircle aria-hidden className="animate-spin" />}
          Test setup
        </Button>
      </div>
      <p
        id="repo-message"
        role="status"
        className={clsx("mt-2 min-h-[42px] sm:min-h-[33px]", "message" in state ? "text-fail" : "text-muted")}
      >
        {"message" in state ? state.message : starting ? "Reading the guide…" : project ? (
          <span key={project} className="appear inline-flex max-w-full items-center gap-2 text-ink">
            <Check aria-hidden className="size-4 shrink-0" />
            <span className="min-w-0">
              Ready to test{" "}
              <span translate="no" className="font-mono text-code break-all">
                {project}
              </span>
            </span>
          </span>
        ) : "Public projects only. A test takes a few minutes."}
      </p>
      <div role="group" aria-label="Projects to try" className="flex flex-wrap items-center gap-2">
        <span className="text-muted">Try</span>
        {EXAMPLES.map((name) => (
          <button
            key={name}
            type="button"
            translate="no"
            disabled={starting}
            onClick={() => {
              setLink(`github.com/${name}`);
              setState({ kind: "ready" });
              input.current!.focus();
            }}
            className="h-8 rounded-control border border-line px-2.5 font-mono text-code text-muted transition-colors hover:border-line-strong hover:text-ink disabled:pointer-events-none pointer-coarse:h-11"
          >
            {name}
          </button>
        ))}
      </div>
    </form>
  );
}
