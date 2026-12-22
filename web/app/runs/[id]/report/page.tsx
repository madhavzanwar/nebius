import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Comparison } from "@/components/comparison";
import { CopyButton } from "@/components/copy-button";
import { GuideDiff } from "@/components/guide-diff";
import { RunHeader } from "@/components/run-header";
import { toPatch } from "@/lib/diff";
import { machineName, passCount, replay } from "@/lib/run";
import { sampleEvents, samplePlan, sampleReport } from "@/lib/sample";

export const metadata: Metadata = { title: `Report: ${samplePlan.repo}` };

export default async function ReportPage({ params }: PageProps<"/runs/[id]/report">) {
  const plan = samplePlan;
  const report = sampleReport;
  if ((await params).id !== plan.id) notFound();

  const { attempts } = replay(plan, sampleEvents);
  const [before, after] = attempts.map((a) => passCount(plan, a));

  return (
    <main id="content" className="page grid gap-12 py-8">
      <div className="grid gap-6">
        <RunHeader plan={plan} title={`Working machines went from ${before} to ${after} of ${plan.machines.length}`}>
          <CopyButton text={report.after} label="Copy fixed guide" />
          <CopyButton
            text={toPatch(report.guidePath, report.before, report.after)}
            label="Copy patch"
            variant="primary"
          />
        </RunHeader>
        <Comparison plan={plan} attempts={attempts} />
      </div>

      <section aria-labelledby="findings">
        <h2 id="findings" className="text-section font-semibold">
          What was wrong
        </h2>
        <ol className="mt-3 border-b border-line">
          {report.findings.map((finding) => {
            const { machine, step, text } = finding.evidence;
            return (
              <li key={finding.title} className="grid gap-x-12 gap-y-4 border-t border-line py-6 lg:grid-cols-2">
                <div>
                  <h3 className="font-semibold">{finding.title}</h3>
                  <p className="mt-1.5 max-w-[60ch] text-muted">{finding.cause}</p>
                  <p className="mt-3 max-w-[60ch]">
                    <span className="font-medium text-pass">Fix: </span>
                    {finding.fix}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-caption text-muted">
                    Seen on{" "}
                    {finding.machines
                      .map((id) => machineName(plan.machines.find((m) => m.id === id)!))
                      .join(" and ")}
                  </p>
                  <p translate="no" className="mt-2 rounded-control bg-fail/12 px-3 py-2 font-mono text-code break-words text-fail">
                    {text}
                  </p>
                  <Link
                    href={{ pathname: `/runs/${plan.id}`, query: { attempt: 0, machine, step } }}
                    className="mt-1 inline-block py-1.5 text-info underline-offset-4 hover:underline"
                  >
                    Open this log<span className="sr-only">: {finding.title}</span>
                  </Link>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="changes" className="grid gap-3">
        <h2 id="changes" className="text-section font-semibold">
          What changed in the guide
        </h2>
        <GuideDiff path={report.guidePath} before={report.before} after={report.after} />
      </section>
    </main>
  );
}
