import Link from "next/link";
import { buttonClass } from "@/components/ui";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main id="content" className="page py-[72px]">
      <h1 className="text-title font-semibold">This page does not exist</h1>
      <p className="mt-2 text-muted">The run may have been removed, or the link may be incomplete.</p>
      <Link href="/" className={buttonClass("primary", "mt-6")}>
        Test a project
      </Link>
    </main>
  );
}
