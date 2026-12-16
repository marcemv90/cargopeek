// Line diff for text files (Myers' algorithm), grouped into unified hunks.
// Pure and framework-free: the text comes from an untrusted image, so this
// module only ever returns plain strings for the page to show as text.

export type LineKind = 'context' | 'add' | 'del';

export interface DiffLine {
  kind: LineKind;
  text: string;
  // 1-based line numbers in the old and the new text, null on the side where
  // the line does not exist.
  oldNo: number | null;
  newNo: number | null;
}

export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

export interface TextDiff {
  hunks: Hunk[];
  added: number;
  removed: number;
  // True when the texts were too different to compare line by line, so the
  // changed region is shown as one block removed and one block added.
  coarse: boolean;
}

// The last line break does not start another line.
export function splitLines(text: string): string[] {
  if (!text) return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

const EQUAL = 0;
const DELETE = 1;
const INSERT = 2;

// Shortest edit script between two lists of line ids. Returns null when it
// needs more than maxEdits edits, which bounds time and memory (the trace of
// every round is kept to walk the path back).
function myers(a: ArrayLike<number>, b: ArrayLike<number>, maxEdits: number): Uint8Array | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, maxEdits);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];

  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    // The furthest x on each diagonal after the previous round.
    trace.push(v.slice(offset - d, offset + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[offset + k] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
  }
  if (found < 0) return null;

  // Walk back from the end, one edit per round.
  const ops: number[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const previous = trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && previous[k - 1 + d] < previous[k + 1 + d]);
    const prevK = down ? k + 1 : k - 1;
    const prevX = previous[prevK + d];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) { ops.push(EQUAL); x--; y--; }
    ops.push(down ? INSERT : DELETE);
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) { ops.push(EQUAL); x--; y--; }
  return Uint8Array.from(ops.reverse());
}

// Compares two texts line by line. context is the number of unchanged lines
// kept around each change. maxEdits bounds the work for texts that have little
// in common (see TextDiff.coarse).
export function diffText(before: string, after: string, context = 3, maxEdits = 2000): TextDiff {
  const a = splitLines(before);
  const b = splitLines(after);

  // Lines become numbers, so comparing two of them is cheap.
  const ids = new Map<string, number>();
  const idOf = (line: string): number => {
    let id = ids.get(line);
    if (id === undefined) ids.set(line, (id = ids.size));
    return id;
  };
  const x = a.map(idOf);
  const y = b.map(idOf);

  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let endA = x.length;
  let endB = y.length;
  while (endA > start && endB > start && x[endA - 1] === y[endB - 1]) { endA--; endB--; }

  const middleA = x.slice(start, endA);
  const middleB = y.slice(start, endB);
  let coarse = false;
  let middle: Uint8Array | null = middleA.length || middleB.length ? myers(middleA, middleB, maxEdits) : new Uint8Array(0);
  if (!middle) {
    coarse = true;
    middle = new Uint8Array(middleA.length + middleB.length);
    middle.fill(DELETE, 0, middleA.length);
    middle.fill(INSERT, middleA.length);
  }

  const ops = new Uint8Array(start + middle.length + (x.length - endA));
  ops.set(middle, start);
  // Where each operation sits in the old and the new text.
  const oldAt = new Int32Array(ops.length + 1);
  const newAt = new Int32Array(ops.length + 1);
  let added = 0;
  let removed = 0;
  for (let i = 0; i < ops.length; i++) {
    oldAt[i + 1] = oldAt[i] + (ops[i] === INSERT ? 0 : 1);
    newAt[i + 1] = newAt[i] + (ops[i] === DELETE ? 0 : 1);
    if (ops[i] === INSERT) added++;
    else if (ops[i] === DELETE) removed++;
  }

  // Changed stretches, merged when the unchanged gap between them is not
  // longer than the context both would show.
  const ranges: [number, number][] = [];
  for (let i = 0; i < ops.length; i++) {
    if (ops[i] === EQUAL) continue;
    let end = i;
    while (end < ops.length && ops[end] !== EQUAL) end++;
    const last = ranges[ranges.length - 1];
    if (last && i - last[1] <= 2 * context) last[1] = end;
    else ranges.push([i, end]);
    i = end;
  }

  const hunks = ranges.map(([from, to]): Hunk => {
    const first = Math.max(0, from - context);
    const last = Math.min(ops.length, to + context);
    const lines: DiffLine[] = [];
    for (let i = first; i < last; i++) {
      const op = ops[i];
      if (op === EQUAL) lines.push({ kind: 'context', text: a[oldAt[i]], oldNo: oldAt[i] + 1, newNo: newAt[i] + 1 });
      else if (op === DELETE) lines.push({ kind: 'del', text: a[oldAt[i]], oldNo: oldAt[i] + 1, newNo: null });
      else lines.push({ kind: 'add', text: b[newAt[i]], oldNo: null, newNo: newAt[i] + 1 });
    }
    return {
      oldStart: oldAt[first] + 1,
      oldCount: oldAt[last] - oldAt[first],
      newStart: newAt[first] + 1,
      newCount: newAt[last] - newAt[first],
      lines,
    };
  });
  return { hunks, added, removed, coarse };
}

// A side with no lines starts at the line before, as in `diff -u`.
export const hunkHeader = (h: Hunk): string =>
  `@@ -${h.oldCount ? h.oldStart : h.oldStart - 1},${h.oldCount} +${h.newCount ? h.newStart : h.newStart - 1},${h.newCount} @@`;
