import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Comparison, resultTitle } from "@/components/comparison";
import { CopyButton } from "@/components/copy-button";
import { GuideDiff } from "@/components/guide-diff";
import { RunHeader } from "@/components/run-header";
import { buttonClass } from "@/components/ui";
import { findRun } from "@/engine/store";
import { toPatch } from "@/lib/diff";
import { machineName, passCount, replay } from "@/lib/run";
import { sampleEvents, samplePlan, sampleReport } from "@/lib/sample";

async function load(id: string) {
  if (id === samplePlan.id) return { plan: samplePlan, report: sampleReport, events: sampleEvents, done: true };
  return findRun(id);
}

export async function generateMetadata({ params }: PageProps<"/runs/[id]/report">): Promise<Metadata> {
  const run = await load((await params).id);
  return { title: run ? `Report: ${run.plan.repo}` : "Report not found" };
}

export default async function ReportPage({ params }: PageProps<"/runs/[id]/report">) {
  const run = await load((await params).id);
  if (!run) notFound();
  const { plan, report } = run;
  if (!run.done) redirect(`/runs/${plan.id}`);

  const { attempts } = replay(plan, run.events);
  const [before, after] = attempts.map((a) => passCount(plan, a));
  const fixed = attempts.length > 1;
  const title = fixed
    ? `Working machines went from ${before} to ${after} of ${plan.machines.length}`
    : resultTitle(plan, attempts[0], "original");

  return (
    <main id="content" className="page grid gap-12 py-8">
      <div className="grid gap-6">
        <RunHeader plan={plan} title={title}>
          {fixed ? (
            <>
              <CopyButton text={report.after} label="Copy fixed guide" />
              <CopyButton
                text={toPatch(report.guidePath, report.before, report.after)}
                label="Copy patch"
                variant="primary"
              />
            </>
          ) : (
            <Link href={`/runs/${plan.id}?attempt=0`} className={buttonClass()}>
              Open the logs
            </Link>
          )}
        </RunHeader>
        <Comparison plan={plan} attempts={attempts} />
      </div>

      <section aria-labelledby="findings">
        <h2 id="findings" className="text-section font-semibold">
          {fixed ? "What was wrong" : "What we found"}
        </h2>
        {report.findings.length === 0 && <p className="mt-3 text-muted">Every step worked on every machine.</p>}
        <ol className="mt-3 border-b border-line empty:hidden">
          {report.findings.map((finding) => {
            const { machine, step, text } = finding.evidence;
            const broken = finding.kind !== "untested";
            return (
              <li key={finding.title} className="grid gap-x-12 gap-y-4 border-t border-line py-6 lg:grid-cols-2">
                <div>
                  {!broken && <p className="text-caption text-info">Not tested, and not counted against the guide</p>}
                  <h3 className="font-semibold">{finding.title}</h3>
                  <p className="mt-1.5 max-w-[60ch] text-muted">{finding.cause}</p>
                  <p className="mt-3 max-w-[60ch]">
                    <span className={fixed ? "font-medium text-pass" : "font-medium"}>
                      {fixed ? "Fix: " : broken ? "Suggested fix: " : "Next: "}
                    </span>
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
                  <p
                    translate="no"
                    className={`mt-2 rounded-control px-3 py-2 font-mono text-code break-words ${broken ? "bg-fail/12 text-fail" : "bg-surface text-muted"}`}
                  >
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

      {fixed && (
        <section aria-labelledby="changes" className="grid gap-3">
          <h2 id="changes" className="text-section font-semibold">
            What changed in the guide
          </h2>
          <GuideDiff path={report.guidePath} before={report.before} after={report.after} />
        </section>
      )}
    </main>
  );
}
