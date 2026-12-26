import type { Change } from "@/lib/story";
import { WithCommands } from "./with-commands";

const oneLine = (command: string) => {
  const [first, ...rest] = command.split("\n");
  return rest.length > 0 ? `${first} …` : first;
};

/** What one fix changed: the commands before and after, and the problems it answers. */
export function ChangeStrip({ name, change, commands }: { name: string; change: Change; commands: string[] }) {
  const { problems, removed, added } = change;
  const reasons = [...new Set(problems.map((p) => p.fix))];
  if (reasons.length + removed.length + added.length === 0) return null;
  return (
    <section aria-label={`What ${name} changed`} className="appear grid gap-x-8 gap-y-3 rounded-box border border-line bg-surface px-3 py-3 sm:px-4 lg:grid-cols-2">
      <div>
        <h2 className="text-caption text-muted">What {name} changed</h2>
        {reasons.map((fix) => (
          <p key={fix} className="mt-1 max-w-[70ch]">
            <WithCommands commands={commands}>{fix}</WithCommands>
          </p>
        ))}
      </div>
      {removed.length + added.length > 0 && (
        <ul translate="no" className="min-w-0 self-center overflow-hidden rounded-control bg-inset font-mono text-code">
          {[...removed.map((text) => ({ text, kind: "Removed" })), ...added.map((text) => ({ text, kind: "Added" }))].map(({ text, kind }, i) => (
            <li
              key={`${kind} ${text}`}
              className={`appear flex gap-3 px-3 py-1 ${kind === "Added" ? "bg-pass/12" : "bg-fail/12"}`}
              style={{ animationDelay: `${i * 120}ms` }}
            >
              <span aria-hidden className={kind === "Added" ? "text-pass" : "text-fail"}>
                {kind === "Added" ? "+" : "−"}
              </span>
              <span className="min-w-0 wrap-anywhere">
                <span className="sr-only">{kind}: </span>
                {oneLine(text)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
