// Lines of a text file: how many there are, which ones the user marked by
// clicking their numbers, and where a search term appears. Plain data in, plain
// data out, so the viewer only has to draw it.

// The number of lines the gutter shows. A final line break ends the last line,
// it does not start another one, and an empty file has none.
export function countLines(text: string): number {
  if (!text) return 0;
  let lines = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < text.length - 1; i = text.indexOf('\n', i + 1)) lines++;
  return lines;
}

// Inclusive, 1-based.
export type LineRange = readonly [from: number, to: number];

// What is marked: the lines kept one by one or in ranges that are already
// settled (`done`), and the range that Shift extends from `anchor` to `focus`.
// Shift moves only that last range, so a click with Shift again shortens it
// and the lines marked before with Ctrl stay.
export interface Marks {
  done: ReadonlySet<number>;
  anchor: number | null;
  focus: number | null;
}

export const NO_MARKS: Marks = { done: new Set(), anchor: null, focus: null };

export const markLine = (line: number): Marks => ({ done: new Set(), anchor: line, focus: line });

export interface ClickKeys {
  shift: boolean;
  // Ctrl, or Cmd on a Mac.
  ctrl: boolean;
}

const span = (marks: Marks): LineRange | null =>
  marks.anchor === null || marks.focus === null ? null : [Math.min(marks.anchor, marks.focus), Math.max(marks.anchor, marks.focus)];

// The marked lines as sorted ranges that touch neither each other nor overlap.
export function markedRanges(marks: Marks): LineRange[] {
  const ranges: [number, number][] = [];
  for (const line of [...marks.done].sort((a, b) => a - b)) {
    const last = ranges[ranges.length - 1];
    if (last && line === last[1] + 1) last[1] = line;
    else ranges.push([line, line]);
  }
  const active = span(marks);
  if (active) ranges.push([active[0], active[1]]);
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
}

export const isMarked = (marks: Marks, line: number): boolean =>
  marks.done.has(line) || ((r) => !!r && line >= r[0] && line <= r[1])(span(marks));

// The marks after a click on the number of `line`.
//  - A plain click marks that line alone. On the only marked line it clears it.
//  - Shift marks every line from the last clicked one to this one. The range
//    from the click before is replaced, what Ctrl marked is kept.
//  - Ctrl adds the line, or removes it when it was marked. It starts the next
//    range for Shift.
export function clickLine(marks: Marks, line: number, keys: ClickKeys): Marks {
  if (keys.shift && marks.anchor !== null) return { done: marks.done, anchor: marks.anchor, focus: line };
  if (keys.ctrl) {
    const done = new Set(marks.done);
    const active = span(marks);
    if (active) for (let n = active[0]; n <= active[1]; n++) done.add(n);
    if (!done.delete(line)) done.add(line);
    return { done, anchor: line, focus: null };
  }
  const only = markedRanges(marks);
  if (only.length === 1 && only[0][0] === line && only[0][1] === line) return NO_MARKS;
  return markLine(line);
}

// The line, counting from 1, that holds the character at `offset`.
export function lineOfOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < offset; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

// Offsets, in the text, where `query` appears, at most `limit` of them. All the
// matches have the length of the query: the comparison without case folds
// letters one to one.
export function findAll(text: string, query: string, matchCase: boolean, limit = 10_000): number[] {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'g' : 'gi');
  const found: number[] = [];
  for (const m of text.matchAll(pattern)) {
    found.push(m.index);
    if (found.length >= limit) break;
  }
  return found;
}
