"use client";

import "./globals.css";

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <main className="page py-[72px]">
          <h1 className="text-title font-semibold">The site could not be shown</h1>
          <p className="mt-2 text-muted">Something went wrong on our side.</p>
          <button type="button" onClick={reset} className="mt-6 h-11 rounded-control bg-ink px-5 font-medium text-canvas">
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
