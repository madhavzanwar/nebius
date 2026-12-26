"use client";

import { Check, Copy } from "lucide-react";
import { type ComponentProps, useEffect, useState } from "react";
import { copyText } from "@/lib/copy";
import { Button } from "./ui";

export function CopyButton({
  text,
  label,
  ...props
}: { text: string; label: string } & Omit<ComponentProps<typeof Button>, "children" | "onClick">) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 2000);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async () => setResult((await copyText(text)) ? "copied" : "failed");
  const shown = result === "copied" ? "Copied" : result === "failed" ? "Could not copy" : label;

  return (
    <Button onClick={copy} {...props}>
      {result === "copied" ? <Check aria-hidden className="land" /> : <Copy aria-hidden />}
      {/* The label keeps its place, so the buttons next to this one do not move. */}
      <span className="grid text-left">
        <span aria-hidden className="invisible col-start-1 row-start-1">
          {label}
        </span>
        <span aria-live="polite" className="col-start-1 row-start-1">
          {shown}
        </span>
      </span>
    </Button>
  );
}
