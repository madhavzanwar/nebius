import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RunScreen } from "@/components/run-screen";
import { sampleEvents, samplePlan } from "@/lib/sample";

export const metadata: Metadata = { title: `Run: ${samplePlan.repo}` };

export default async function RunPage({ params, searchParams }: PageProps<"/runs/[id]">) {
  if ((await params).id !== samplePlan.id) notFound();

  const { attempt, machine, step } = await searchParams;
  const cellIsKnown =
    samplePlan.machines.some((m) => m.id === machine) &&
    samplePlan.steps.some((s) => s.id === step);
  const cell = cellIsKnown ? { machine: String(machine), step: String(step) } : undefined;
  const open = attempt === "0" || attempt === "1" ? { attempt: Number(attempt), cell } : undefined;

  return <RunScreen plan={samplePlan} events={sampleEvents} open={open} />;
}
