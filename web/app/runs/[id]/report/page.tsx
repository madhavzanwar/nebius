import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Comparison, resultLine, resultTitle } from "@/components/comparison";
import { CopyButton } from "@/components/copy-button";
import { GuideDiff } from "@/components/guide-diff";
import { WithCommands } from "@/components/with-commands";
import { RunHeader } from "@/components/run-header";
import { buttonClass } from "@/components/ui";
import { findRun } from "@/engine/store";
import { toPatch } from "@/lib/diff";
import { countStatus, EXAMPLE_ID, machineName, passCount, replay } from "@/lib/run";
import { commandsOf } from "@/lib/story";
import { example } from "@/lib/example";

async function load(id: string) {
  if (id === EXAMPLE_ID) return { ...example, done: true };
  return findRun(id);
}

export async function generateMetadata({ params }: PageProps<"/runs/[id]/report">): Promise<Metadata> {
  const run = await load((await params).id);
  return run ? { title: `Report: ${run.plan.repo}`, description: resultLine(run) } : { title: "Report not found" };
}

export default async function ReportPage({ params }: PageProps<"/runs/[id]/report">) {
  const run = await load((await params).id);
  if (!run) notFound();
  const { plan, report } = run;
  if (!run.done) redirect(`/runs/${plan.id}`);

  const state = replay(plan, run.events);
  const { attempts, best } = state;
  const commands = commandsOf(state);
  const fixed = report.changes.length > 0;
  const more = fixed && passCount(plan, attempts[best!]) > passCount(plan, attempts[0]);
  const title = more
    ? `Working machines went from ${passCount(plan, attempts[0])} to ${passCount(plan, attempts[best!])} of ${plan.machines.length}`
    : fixed
      ? "The problems we found are fixed, but the test could not finish here"
      : resultTitle(plan, attempts[0], 0);
  const unfinished = attempts.slice(1).some((a) => countStatus(plan, a, "untested") > 0);
  const machineList = (ids: string[]) =>
    ids.map((id) => machineName(plan.machines.find((m) => m.id === id)!)).join(" and ");
  const guide = report.changes.find((c) => c.path === report.guidePath);

  return (
    <main id="content" className="page grid gap-12 py-8">
      <div className="grid gap-6">
        <RunHeader plan={plan} title={title}>
          {fixed ? (
            <>
              <Link href={`/runs/${plan.id}`} className={buttonClass("quiet")}>
                See the run
              </Link>
              {guide && <CopyButton text={guide.after} label="Copy fixed guide" />}
              <CopyButton
                text={report.changes.map((c) => toPatch(c.path, c.before, c.after)).join("")}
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
        <Comparison plan={plan} state={state} />
        {fixed && !more && (
          <p className="max-w-[80ch] text-muted">
            The fixed guide got past every problem of the original. What stops it now is something our test machine lacks, so run the last step yourself before you rely on it.
          </p>
        )}
        {attempts.length > 1 && !fixed && (
          <p className="max-w-[80ch] text-muted">
            {unfinished
              ? "We changed the guide, but the new test could not finish on every machine. There is no patch until it does."
              : "We tried to fix the guide, but no change made more machines work. That is why there is no patch."}
          </p>
        )}
      </div>

      <section aria-labelledby="findings">
        <h2 id="findings" className="text-section font-semibold">
          What we found
        </h2>
        {report.findings.length === 0 && <p className="mt-3 text-muted">Every step worked on every machine.</p>}
        <ol className="mt-3 border-b border-line empty:hidden">
          {report.findings.map((finding) => {
            const { attempt, machine, step, text } = finding.evidence;
            const broken = finding.kind !== "untested";
            return (
              <li key={`${attempt} ${step} ${finding.title}`} className="grid gap-x-12 gap-y-4 border-t border-line py-6 lg:grid-cols-2">
                <div>
                  {broken && fixed && finding.outcome !== "fixed" && (
                    <p className="text-caption text-fail">
                      Still broken{finding.outcome === "partly" && ` on ${machineList(finding.stillOn)}`}
                    </p>
                  )}
                  {!broken && <p className="text-caption text-info">Not tested, and not counted against the guide</p>}
                  <h3 className="font-semibold">{finding.title}</h3>
                  <p className="mt-1.5 max-w-[60ch] text-muted">
                    <WithCommands commands={commands}>{finding.cause}</WithCommands>
                  </p>
                  <p className="mt-3 max-w-[60ch]">
                    <span className={finding.outcome === "fixed" ? "font-medium text-pass" : "font-medium"}>
                      {finding.outcome === "fixed" ? "Fixed: " : finding.outcome === "partly" ? "Partly fixed: " : broken ? "Suggested fix: " : "Next: "}
                    </span>
                    <WithCommands commands={commands}>{finding.fix}</WithCommands>
                    {fixed && finding.outcome === "fixed" && (
                      <a href="#changes" className="mt-1 block w-fit py-1.5 text-info underline-offset-4 hover:underline pointer-coarse:py-3">
                        See the changed lines<span className="sr-only">: {finding.title}</span>
                      </a>
                    )}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-caption text-muted">
                    {finding.behind ? "Hidden until the problem before it was out of the way. " : attempt > 0 && `Appeared after fix ${attempt}. `}
                    {finding.byNemotron && "Explained by Nemotron. "}
                    Seen on{" "}
                    {machineList(finding.machines)}
                  </p>
                  <p
                    translate="no"
                    className={`mt-2 rounded-control px-3 py-2 font-mono text-code break-words ${broken ? "bg-fail/12 text-fail" : "bg-surface text-muted"}`}
                  >
                    {text}
                  </p>
                  <Link
                    href={{ pathname: `/runs/${plan.id}`, query: { attempt, machine, step } }}
                    className="mt-1 inline-block py-1.5 text-info underline-offset-4 hover:underline pointer-coarse:py-3"
                  >
                    Open this log<span className="sr-only">: {finding.title}</span>
                  </Link>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {report.pictures && report.pictures.length > 0 && (
        <section aria-labelledby="pictures">
          <h2 id="pictures" className="text-section font-semibold">
            Compared with the guide&rsquo;s pictures
          </h2>
          <p className="mt-2 max-w-[80ch] text-muted">Nemotron looked at the pictures in the guide and at what the run gave. This does not change the test result.</p>
          <ul className="mt-3 border-b border-line">
            {report.pictures.map(({ path, shows, result, reason }) => (
              <li key={path} className="grid gap-x-12 gap-y-2 border-t border-line py-6 lg:grid-cols-2">
                <div>
                  <p className={`text-caption ${result === "matches" ? "text-pass" : "text-fail"}`}>
                    {result === "matches" ? "The run gave the same result" : "The run gave a different result"}
                  </p>
                  <h3 className="font-semibold">{shows}</h3>
                  <p className="mt-1.5 max-w-[60ch] text-muted">{reason}</p>
                </div>
                <p>
                  <a
                    href={`https://github.com/${plan.repo}/blob/${plan.commit}/${path.split("/").map(encodeURIComponent).join("/")}`}
                    className="inline-block py-1.5 break-all text-info underline-offset-4 hover:underline"
                  >
                    {path}
                  </a>
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {fixed && (
        <section aria-labelledby="changes" className="grid gap-3">
          <h2 id="changes" className="text-section font-semibold">
            What to change
          </h2>
          {report.changes.map((change) => (
            <GuideDiff key={change.path} {...change} />
          ))}
        </section>
      )}
    </main>
  );
}
