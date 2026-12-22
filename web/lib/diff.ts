export interface DiffLine {
  kind: "same" | "removed" | "added";
  text: string;
  oldNumber?: number;
  newNumber?: number;
  /** Start and end of the changed part, when this line replaces a similar one */
  changed?: [number, number];
}

/** Line diff by longest common subsequence. Setup guides are short, so O(n*m) is fine. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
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
  return markChangedWords(lines);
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
