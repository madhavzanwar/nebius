"use client";

import { ArrowRight, LoaderCircle } from "lucide-react";
import { useLinkStatus } from "next/link";

/** The arrow of a link. It turns into a spinner while the next page loads. */
export function LinkArrow() {
  const { pending } = useLinkStatus();
  return pending ? (
    <>
      <LoaderCircle aria-hidden className="animate-spin" />
      <span role="status" className="sr-only">
        Loading…
      </span>
    </>
  ) : (
    <ArrowRight aria-hidden />
  );
}
