"use client";

import Link from "next/link";
import { Button, buttonClass } from "@/components/ui";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main id="content" className="page py-[72px]">
      <h1 className="text-title font-semibold">This page could not be shown</h1>
      <p className="mt-2 text-muted">Something went wrong on our side. Try again, or start a new test.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant="primary" onClick={reset}>
          Try again
        </Button>
        <Link href="/" className={buttonClass()}>
          Test a project
        </Link>
      </div>
    </main>
  );
}
