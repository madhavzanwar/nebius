import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { resultLine } from "@/components/comparison";
import { LiveRunScreen, RecordedRunScreen } from "@/components/run-screen";
import { findRun } from "@/engine/store";
import { example } from "@/lib/example";
import { EXAMPLE_ID } from "@/lib/run";

export async function generateMetadata({ params }: PageProps<"/runs/[id]">): Promise<Metadata> {
  const { id } = await params;
  const run = id === EXAMPLE_ID ? { ...example, done: true } : await findRun(id);
  if (!run) return { title: "Run not found" };
  return { title: `Run: ${run.plan.repo}`, description: resultLine(run) };
}

/** Which log is open stands in the query, and the screen reads it there. */
export default async function RunPage({ params, searchParams }: PageProps<"/runs/[id]">) {
  const { id } = await params;
  await searchParams;
  if (id === EXAMPLE_ID) return <RecordedRunScreen plan={example.plan} events={example.events} report={example.report} />;
  const run = await findRun(id);
  if (!run) notFound();
  return <LiveRunScreen plan={run.plan} events={[...run.events]} done={run.done} report={run.done ? run.report : undefined} />;
}
