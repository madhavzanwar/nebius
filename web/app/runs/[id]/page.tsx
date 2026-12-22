import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LiveRunScreen, SampleRunScreen } from "@/components/run-screen";
import { findRun } from "@/engine/store";
import { planOf, replay } from "@/lib/run";
import { sampleEvents, samplePlan } from "@/lib/sample";

export async function generateMetadata({ params }: PageProps<"/runs/[id]">): Promise<Metadata> {
  const { id } = await params;
  const plan = id === samplePlan.id ? samplePlan : (await findRun(id))?.plan;
  return { title: plan ? `Run: ${plan.repo}` : "Run not found" };
}

export default async function RunPage({ params, searchParams }: PageProps<"/runs/[id]">) {
  const { id } = await params;
  const run = id === samplePlan.id ? null : await findRun(id);
  if (!run && id !== samplePlan.id) notFound();
  const plan = run?.plan ?? samplePlan;

  const { attempt, machine, step } = await searchParams;
  const index = /^\d$/.test(String(attempt)) ? Number(attempt) : null;
  const state = replay(plan, run?.events ?? sampleEvents);
  const cellIsKnown =
    index !== null &&
    plan.machines.some((m) => m.id === machine) &&
    planOf(plan, state, index).steps.some((s) => s.id === step);
  const cell = cellIsKnown ? { machine: String(machine), step: String(step) } : undefined;
  const open = index !== null && index < state.attempts.length ? { attempt: index, cell } : undefined;

  return run ? (
    <LiveRunScreen plan={plan} events={[...run.events]} done={run.done} open={open} />
  ) : (
    <SampleRunScreen plan={plan} events={sampleEvents} open={open} />
  );
}
