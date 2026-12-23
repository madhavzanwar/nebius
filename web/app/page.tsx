import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Comparison } from "@/components/comparison";
import { RepoForm } from "@/components/repo-form";
import { buttonClass, RecordedTag } from "@/components/ui";
import { replay } from "@/lib/run";
import { example, recordedOn } from "@/lib/example";

export default function Home() {
  const { plan, report, events } = example;
  const { attempts } = replay(plan, events);
  return (
    <main id="content" className="page grid gap-12 py-12 sm:py-[72px]">
      <div className="grid gap-x-16 gap-y-8 lg:grid-cols-2 lg:items-end">
        <div>
          <h1 className="text-heading-sm font-semibold tracking-[-0.025em] sm:text-heading">
            Find out if a setup guide works, on machines that have never seen it
          </h1>
          <p className="mt-4 max-w-[52ch] text-section text-muted">
            Paste an AI project. Its guide is followed step by step on fresh machines. If it breaks, the
            guide is fixed and tested again from the start.
          </p>
        </div>
        <RepoForm />
      </div>

      <section aria-labelledby="example-title" className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h2 id="example-title" translate="no" className="font-mono text-code font-medium break-all">
              {plan.repo}
            </h2>
            <RecordedTag />
          </div>
          <Link href={`/runs/${plan.id}`} className={buttonClass()}>
            Watch this run
            <ArrowRight aria-hidden />
          </Link>
        </div>
        <p className="text-muted">A real test from {recordedOn}. The table shows each version of the guide on each machine.</p>
        <Comparison plan={plan} attempts={attempts} />
        <ul className="mt-4 grid gap-x-16 gap-y-6 lg:grid-cols-3">
          {report.findings.map(({ title, cause, fix, evidence: { attempt, machine, step } }) => (
            <li key={title}>
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-1 max-w-[60ch] text-muted">{cause}</p>
              <p className="mt-2 max-w-[60ch]">
                <span className="font-medium text-pass">Fixed: </span>
                {fix}
              </p>
              <Link
                href={{ pathname: `/runs/${plan.id}`, query: { attempt, machine, step } }}
                className="mt-1 inline-block py-1.5 text-info underline-offset-4 hover:underline"
              >
                See it in the log<span className="sr-only">: {title}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
