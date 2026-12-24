/** Sets the commands of the run apart from the sentence around them. `commands` has the longest first. */
export function WithCommands({ children, commands }: { children: string; commands: string[] }) {
  const known = commands.filter((c) => children.includes(c)).map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (known.length === 0) return children;
  return children.split(new RegExp(`(${known.join("|")})`)).map((part, i) =>
    i % 2 === 1 ? (
      <code key={i} translate="no" className="rounded-[3px] bg-raised px-1 py-px font-mono text-code">
        {part}
      </code>
    ) : (
      part
    ),
  );
}
