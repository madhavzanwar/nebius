import Link from "next/link";
import { type Chapter, GuideStory } from "@/components/guide-story";
import { LinkArrow } from "@/components/link-arrow";
import { RepoForm } from "@/components/repo-form";
import { buttonClass, RecordedTag } from "@/components/ui";
import { example, recordedOn } from "@/lib/example";
import { type Attempt, passCount, planOf, replay } from "@/lib/run";
import { changeBefore, commandsOf } from "@/lib/story";

const { plan, report, events } = example;
const state = replay(plan, events);

/** The table needs the results and times. The logs would make the page ten times as heavy. */
const withoutLogs = (attempt: Attempt): Attempt =>
  Object.fromEntries(
    Object.entries(attempt).map(([machine, steps]) => [
      machine,
      Object.fromEntries(Object.entries(steps).map(([step, cell]) => [step, { ...cell, log: [] }])),
    ]),
  );

const chapters = state.attempts.map((attempt, i): Chapter => {
  const shown = planOf(plan, state, i);
  const href = (machine: string, step: string) => `/runs/${plan.id}?${new URLSearchParams({ attempt: String(i), machine, step })}`;
  const working = passCount(plan, attempt);
  const [machine, step] = [plan.machines[0].id, shown.steps[shown.steps.length - 1].id];
  return {
    plan: shown,
    attempt: withoutLogs(attempt),
    working,
    change: changeBefore(plan, state, report.findings, i),
    proofs:
      working === plan.machines.length
        ? [{ title: "The project runs to the end", text: attempt[machine][step].log.at(-1)!.text, href: href(machine, step), works: true }]
        : report.findings
            .filter((f) => f.evidence.attempt === i)
            .map(({ title, evidence }) => ({ title, text: evidence.text, href: href(evidence.machine, evidence.step), works: false })),
  };
});

export default function Home() {
  return (
    <main id="content" className="page grid gap-10 py-8 sm:gap-12 sm:py-14">
      <div className="grid gap-x-16 gap-y-6 lg:grid-cols-2 lg:items-end">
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

      <section aria-labelledby="example-title" className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
              <span translate="no" className="font-mono text-code break-all">
                {plan.repo}
              </span>
              <RecordedTag />
              <span className="text-caption">{recordedOn}</span>
            </p>
            <h2 id="example-title" className="mt-1.5 text-title font-semibold tracking-[-0.01em]">
              {state.best === 1 ? "One fix" : `${state.best} fixes`} took this guide from {chapters[0].working} to {chapters[state.best!].working} of {plan.machines.length} machines
            </h2>
          </div>
          <Link href={`/runs/${plan.id}`} className={buttonClass()}>
            Watch the full run
            <LinkArrow />
          </Link>
        </div>
        <GuideStory chapters={chapters} commands={commandsOf(state)} />
        <p className="text-caption text-muted">
          These test machines have no GPU. A step that needs one is marked &ldquo;Not tested&rdquo; and never counts against the guide.
        </p>
      </section>
    </main>
  );
}
