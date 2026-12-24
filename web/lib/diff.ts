export interface DiffLine {
  kind: "same" | "removed" | "added";
  text: string;
  oldNumber?: number;
  newNumber?: number;
  /** Start and end of the changed part, when this line replaces a similar one */
  changed?: [number, number];
}

/** Above this many comparisons, everything between the first and the last change counts as changed. */
const MAX_COMPARED = 4_000_000;

/** Line diff by longest common subsequence, between the first and the last change. */
export function diffLines(before: string, after: string): DiffLine[] {
  const old = before.split("\n");
  const now = after.split("\n");
  const shortest = Math.min(old.length, now.length);
  let head = 0;
  while (head < shortest && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < shortest - head && old.at(-1 - tail) === now.at(-1 - tail)) tail++;
  const a = old.slice(head, old.length - tail);
  const b = now.slice(head, now.length - tail);
  const same = (text: string, i: number, j: number): DiffLine => ({ kind: "same", text, oldNumber: i + 1, newNumber: j + 1 });
  return markChangedWords([
    ...old.slice(0, head).map((text, i) => same(text, i, i)),
    ...compareLines(a, b).map((l) => ({ ...l, ...(l.oldNumber && { oldNumber: l.oldNumber + head }), ...(l.newNumber && { newNumber: l.newNumber + head }) })),
    ...old.slice(old.length - tail).map((text, i) => same(text, old.length - tail + i, now.length - tail + i)),
  ]);
}

function compareLines(a: string[], b: string[]): DiffLine[] {
  if (a.length * b.length > MAX_COMPARED)
    return [...a.map((text, i) => ({ kind: "removed" as const, text, oldNumber: i + 1 })), ...b.map((text, j) => ({ kind: "added" as const, text, newNumber: j + 1 }))];
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: "same", text: a[i], oldNumber: ++i, newNumber: ++j });
    } else if (i < a.length && (j === b.length || lcs[i + 1][j] >= lcs[i][j + 1])) {
      lines.push({ kind: "removed", text: a[i], oldNumber: ++i });
    } else {
      lines.push({ kind: "added", text: b[j], newNumber: ++j });
    }
  }
  return lines;
}

/** Pairs each run of removed lines with the added lines after it and marks the part that differs. */
function markChangedWords(lines: DiffLine[]): DiffLine[] {
  const result = lines.map((line) => ({ ...line }));
  for (let start = 0; start < result.length; start++) {
    if (result[start].kind !== "removed") continue;
    let mid = start;
    while (result[mid]?.kind === "removed") mid++;
    let end = mid;
    while (result[end]?.kind === "added") end++;
    for (let k = 0; k < Math.min(mid - start, end - mid); k++) {
      const x = result[start + k];
      const y = result[mid + k];
      const shortest = Math.min(x.text.length, y.text.length);
      let head = 0;
      while (head < shortest && x.text[head] === y.text[head]) head++;
      let tail = 0;
      while (tail < shortest - head && x.text.at(-1 - tail) === y.text.at(-1 - tail)) tail++;
      // Never cut a word in two: go back to where it starts, and on to where it ends.
      const cuts = (text: string, at: number) => /\w/.test(text[at - 1] ?? "") && /\w/.test(text[at] ?? "");
      while (head > 0 && (cuts(x.text, head) || cuts(y.text, head))) head--;
      while (tail > 0 && (cuts(x.text, x.text.length - tail) || cuts(y.text, y.text.length - tail))) tail--;
      if (head + tail > 0) {
        x.changed = [head, x.text.length - tail];
        y.changed = [head, y.text.length - tail];
      }
    }
    start = end - 1;
  }
  return result;
}

/** Groups the changes with a few unchanged lines around each, as `git diff` does. */
export function toHunks(lines: DiffLine[], context = 3): DiffLine[][] {
  const keep = lines.map((_, i) => lines.slice(Math.max(0, i - context), i + context + 1).some((l) => l.kind !== "same"));
  const hunks: DiffLine[][] = [];
  lines.forEach((line, i) => {
    if (!keep[i]) return;
    if (!keep[i - 1]) hunks.push([]);
    hunks[hunks.length - 1].push(line);
  });
  return hunks;
}

/** A patch that `git apply` accepts. */
export function toPatch(path: string, before: string, after: string): string {
  const sign = { same: " ", removed: "-", added: "+" };
  const body: string[] = [`--- a/${path}`, `+++ b/${path}`];
  // A trailing newline produces a final empty "line" that is not part of the file. Without one,
  // the last line must say so, and it then differs from the same line with a newline.
  const mark = "\u0000";
  const prepare = (text: string) => (text.endsWith("\n") ? text.slice(0, -1) : text + mark);
  const all = diffLines(prepare(before), prepare(after));
  let oldAt = 1;
  let newAt = 1;
  const position = new Map(all.map((l) => {
    const at: [number, number] = [oldAt, newAt];
    if (l.kind !== "added") oldAt++;
    if (l.kind !== "removed") newAt++;
    return [l, at];
  }));
  for (const hunk of toHunks(all)) {
    const oldCount = hunk.filter((l) => l.kind !== "added").length;
    const newCount = hunk.filter((l) => l.kind !== "removed").length;
    const [oldStart, newStart] = position.get(hunk[0])!;
    body.push(`@@ -${oldCount ? oldStart : oldStart - 1},${oldCount} +${newCount ? newStart : newStart - 1},${newCount} @@`);
    for (const l of hunk) {
      body.push(sign[l.kind] + l.text.replace(mark, ""));
      if (l.text.endsWith(mark)) body.push("\\ No newline at end of file");
    }
  }
  return `${body.join("\n")}\n`;
}
