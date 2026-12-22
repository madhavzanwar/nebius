"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRef, useState } from "react";
import { parseRepo } from "@/lib/repo";
import { Button } from "./ui";

type Message = { kind: "invalid" } | { kind: "not-connected"; repo: string };

export function RepoForm() {
  const [message, setMessage] = useState<Message | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const invalid = message?.kind === "invalid";

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const repo = parseRepo(input.current!.value);
        setMessage(repo ? { kind: "not-connected", repo } : { kind: "invalid" });
        if (!repo) input.current!.focus();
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
          onChange={() => setMessage(null)}
          className={clsx(
            "h-11 min-w-0 rounded-control border bg-surface px-3.5 font-mono text-field placeholder:text-faint sm:flex-1 sm:text-body",
            invalid ? "border-fail" : "border-line-strong",
          )}
        />
        <Button type="submit" variant="primary" className="h-11 px-5">
          Test setup
        </Button>
      </div>
      <p id="repo-message" role="status" className={clsx("mt-2 min-h-[42px]", invalid ? "text-fail" : "text-muted")}>
        {invalid && "That is not a GitHub project link. Paste one like github.com/owner/project."}
        {message?.kind === "not-connected" && (
          <>
            <span translate="no" className="break-all">{message.repo}</span> is a valid link, but live testing is not connected yet.{" "}
            <Link href="/runs/sample" className="text-info underline underline-offset-4">
              Watch the sample run
            </Link>
          </>
        )}
      </p>
    </form>
  );
}
