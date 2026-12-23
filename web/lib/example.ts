import type { RunEvent, RunPlan, RunReport } from "./run";
import recording from "./example-run.json";

interface Recording {
  /** The day of the run */
  recorded: string;
  plan: RunPlan;
  report: RunReport;
  events: RunEvent[];
}

/** A real run of a real project, saved as the test engine wrote it. Only its id was changed. */
export const example = recording as Recording;

/** "23 December 2026" */
export const recordedOn = new Date(example.recorded).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });
