import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { NavLink } from "@/components/nav-link";
import { site } from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: site.name, template: `%s · ${site.name}` },
  description: site.description,
  // The address of the public site, for the preview that a shared link shows
  metadataBase: new URL(process.env.SITE_URL || "http://localhost:3000"),
  openGraph: { type: "website", siteName: site.name },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { themeColor: "#0e0f11", colorScheme: "dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>
        <a
          href="#content"
          className="sr-only z-10 rounded-control bg-ink px-3.5 py-2 font-medium text-canvas focus:not-sr-only focus:fixed focus:top-2.5 focus:left-4"
        >
          Skip to content
        </a>
        <div className="border-b border-line">
          <nav aria-label="Main" className="page flex h-14 items-center justify-between gap-4">
            <Link href="/" className="flex items-center gap-2.5 py-2 font-semibold">
              <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-current">
                <rect width="7" height="7" rx="1.5" />
                <rect x="9" width="7" height="7" rx="1.5" opacity=".4" />
                <rect y="9" width="7" height="7" rx="1.5" opacity=".4" />
                <rect x="9" y="9" width="7" height="7" rx="1.5" />
              </svg>
              {site.name}
            </Link>
            <NavLink href="/runs/example">Example run</NavLink>
          </nav>
        </div>
        {children}
      </body>
    </html>
  );
}
