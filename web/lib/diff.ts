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

/** A patch that `git apply` accepts, with the whole file as one hunk. */
export function toPatch(path: string, before: string, after: string): string {
  const sign = { same: " ", removed: "-", added: "+" };
  // A trailing newline produces a final empty "line" that is not part of the file.
  const count = (text: string) => text.replace(/\n$/, "").split("\n").length;
  const body = diffLines(before.replace(/\n$/, ""), after.replace(/\n$/, "")).map((l) => sign[l.kind] + l.text);
  return [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${count(before)} +1,${count(after)} @@`,
    ...body,
    "",
  ].join("\n");
}
