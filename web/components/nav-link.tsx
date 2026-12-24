"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLink({ href, children }: { href: string; children: string }) {
  const here = usePathname() === href;
  return (
    <Link href={href} aria-current={here ? "page" : undefined} className="py-2 text-muted transition-colors hover:text-ink aria-[current]:text-ink pointer-coarse:py-3">
      {children}
    </Link>
  );
}
