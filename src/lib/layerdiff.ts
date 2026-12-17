// How the build of two tags differs, step by step. The two histories are lined up
// on what each step does (the instruction and its arguments), so a step that both
// have meets its twin and what is left in between is what was added or removed.
// Framework-free.
import type { Step } from './image';

export type StepStatus =
  // The same instruction, and the same layer when it has one.
  | 'same'
  // The same instruction, but it wrote another layer: its result changed (a base
  // that moved, a COPY of files that changed, a RUN that gave other output).
  | 'rebuilt'
  // Another instruction of the same kind where the other image has one: an ENV with a
  // new value, a RUN with one more package.
  | 'changed'
  | 'removed'
  | 'added';

export interface StepPair {
  status: StepStatus;
  before: Step | null;
  after: Step | null;
}

export interface LayersDiff {
  pairs: StepPair[];
  counts: Record<StepStatus, number>;
  // Compressed size of the layers of each image.
  size: [number, number];
  // Layers both images have, by digest.
  sharedLayers: number;
}

const keyOf = (step: Step): string => `${step.op}\0${step.args}`;

// The steps both histories have, in order, as pairs of positions: the longest
// common subsequence of the keys. Histories are a few dozen steps, so the table is small.
function align(a: readonly string[], b: readonly string[]): [number, number][] {
  const width = b.length + 1;
  const table = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const out: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push([i++, j++]);
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return out;
}

// What lies between two steps both images have: the steps only one of them has. Those of
// the same kind of instruction meet in order, as a step that changed; the others are
// removed or added.
function between(before: readonly Step[], after: readonly Step[]): StepPair[] {
  const pending = [...after];
  const paired = new Map<Step, Step>();
  for (const step of before) {
    const at = pending.findIndex((other) => other.op === step.op);
    if (at !== -1) paired.set(step, pending.splice(at, 1)[0]);
  }
  const taken = new Set(paired.values());
  const out: StepPair[] = [];
  let next = 0;
  // Removed and changed steps in the order of the old history, then what is only new, so
  // a changed step keeps its place and the new ones follow it.
  for (const step of before) {
    const twin = paired.get(step);
    if (twin) {
      // Added steps that come before the twin in the new history sit first.
      while (next < after.length && after[next] !== twin) {
        if (!taken.has(after[next])) out.push({ status: 'added', before: null, after: after[next] });
        next++;
      }
      next++;
      out.push({ status: 'changed', before: step, after: twin });
    } else {
      out.push({ status: 'removed', before: step, after: null });
    }
  }
  for (; next < after.length; next++) if (!taken.has(after[next])) out.push({ status: 'added', before: null, after: after[next] });
  return out;
}

export function diffLayers(before: readonly Step[], after: readonly Step[]): LayersDiff {
  const matches = align(before.map(keyOf), after.map(keyOf));
  const pairs: StepPair[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...matches, [before.length, after.length] as [number, number]]) {
    pairs.push(...between(before.slice(i, x), after.slice(j, y)));
    if (x < before.length) {
      const [left, right] = [before[x], after[y]];
      // Steps with no layer (ENV, CMD) are the same as soon as they read the same. A step
      // that writes a layer is, only when it wrote the same one.
      const same = (left.layer?.digest ?? null) === (right.layer?.digest ?? null);
      pairs.push({ status: same ? 'same' : 'rebuilt', before: left, after: right });
    }
    i = x + 1;
    j = y + 1;
  }

  const counts: Record<StepStatus, number> = { same: 0, rebuilt: 0, changed: 0, removed: 0, added: 0 };
  for (const pair of pairs) counts[pair.status]++;
  const layers = (steps: readonly Step[]) => steps.flatMap((s) => (s.layer ? [s.layer] : []));
  const [x, y] = [layers(before), layers(after)];
  const inBefore = new Set(x.map((l) => l.digest));
  return {
    pairs,
    counts,
    size: [x.reduce((sum, l) => sum + l.size, 0), y.reduce((sum, l) => sum + l.size, 0)],
    sharedLayers: new Set(y.filter((l) => inBefore.has(l.digest)).map((l) => l.digest)).size,
  };
}

// Steps that differ: everything but `same`.
export const changedSteps = (diff: LayersDiff): number => diff.pairs.length - diff.counts.same;
