"use client";

import clsx from "clsx";
import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { parseRepo } from "@/lib/repo";
import { Button } from "./ui";

type State = { kind: "ready" } | { kind: "starting" } | { kind: "invalid" | "failed"; message: string };

export function RepoForm() {
  const [state, setState] = useState<State>({ kind: "ready" });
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
      });
      const body = await response.json();
      if (response.ok) router.push(`/runs/${body.id}`);
      else setState({ kind: "failed", message: body.error });
    } catch {
      setState({ kind: "failed", message: "The server did not answer. Check your connection and try again." });
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (starting) return;
        const link = input.current!.value;
        if (parseRepo(link)) return void start(link);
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
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="github.com/owner/project…"
          aria-invalid={invalid}
          aria-describedby="repo-message"
          readOnly={starting}
          onChange={() => setState({ kind: "ready" })}
          className={clsx(
            "h-11 min-w-0 rounded-control border bg-surface px-3.5 font-mono text-field placeholder:text-faint sm:flex-1 sm:text-body",
            invalid ? "border-fail" : "border-line-strong",
          )}
        />
        <Button type="submit" variant="primary" aria-disabled={starting} className="h-11 px-5">
          {starting && <LoaderCircle aria-hidden className="animate-spin" />}
          Test setup
        </Button>
      </div>
      <p
        id="repo-message"
        role="status"
        className={clsx("mt-2 min-h-[42px]", "message" in state ? "text-fail" : "text-muted")}
      >
        {"message" in state ? state.message : starting ? "Reading the guide…" : "Public projects only. A test takes a few minutes."}
      </p>
    </form>
  );
}
