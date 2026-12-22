import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Comparison } from "@/components/comparison";
import { RepoForm } from "@/components/repo-form";
import { buttonClass, SampleTag } from "@/components/ui";
import { replay } from "@/lib/run";
import { sampleEvents, samplePlan, sampleReport } from "@/lib/sample";

export default function Home() {
  const { attempts } = replay(samplePlan, sampleEvents);
  return (
    <main id="content" className="page grid gap-12 py-12 sm:py-[72px]">
      <div className="grid gap-x-16 gap-y-8 lg:grid-cols-2 lg:items-end">
        <div>
          <h1 className="text-heading-sm font-semibold tracking-[-0.025em] sm:text-heading">
            Find out if a setup guide works, on machines that have never seen it
          </h1>
          <p className="mt-4 max-w-[52ch] text-section text-muted">
            Paste an AI project. Its guide is followed step by step on fresh CPU and GPU machines. If it breaks, the
            guide is fixed and tested again from the start.
          </p>
        </div>
        <RepoForm />
      </div>

      <section aria-labelledby="sample-title" className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h2 id="sample-title" translate="no" className="font-mono text-code font-medium break-all">
              {samplePlan.repo}
            </h2>
            <SampleTag />
          </div>
          <Link href={`/runs/${samplePlan.id}`} className={buttonClass()}>
            Watch this run
            <ArrowRight aria-hidden />
          </Link>
        </div>
        <Comparison plan={samplePlan} attempts={attempts} />
        <ul className="mt-4 grid gap-x-16 gap-y-6 lg:grid-cols-2">
          {sampleReport.findings.map(({ title, cause, evidence: { machine, step } }) => (
            <li key={title}>
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-1 max-w-[60ch] text-muted">{cause}</p>
              <Link
                href={{ pathname: `/runs/${samplePlan.id}`, query: { attempt: 0, machine, step } }}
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
