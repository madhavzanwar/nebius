"use client";

import { Check, Copy } from "lucide-react";
import { type ComponentProps, useEffect, useState } from "react";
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

  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setResult("copied"),
      () => setResult("failed"),
    );

  return (
    <Button onClick={copy} {...props}>
      {result === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{result === "copied" ? "Copied" : result === "failed" ? "Could not copy" : label}</span>
    </Button>
  );
}
