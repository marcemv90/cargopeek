import { describe, expect, test } from 'vitest';
import { aspectsOf, compareLayers, describeChange, fileHistory, formatDelta, indexPaths, searchPaths } from '../src/lib/compare';
import { classify } from '../src/lib/contents';
import { diffText, hunkHeader, splitLines } from '../src/lib/diff';
import type { TarEntry } from '../src/lib/tar';

const entry = (path: string, over: Partial<TarEntry> = {}): TarEntry =>
  ({ path, type: 'file', size: 10, mode: 0o644, mtime: 1000, uid: 0, gid: 0, uname: '', gname: '', link: '', ...over });
const dir = (path: string, over: Partial<TarEntry> = {}) => entry(path, { type: 'dir', size: 0, mode: 0o755, ...over });
const layer = (...entries: TarEntry[]) => ({ entries });

// Rebuilds the two texts from a diff, to prove nothing is lost or invented.
function replay(before: string, after: string, context = 3) {
  const a = splitLines(before);
  const b = splitLines(after);
  const diff = diffText(before, after, context);
  const outA: string[] = [];
  const outB: string[] = [];
  let at = 0;
  for (const hunk of diff.hunks) {
    // Lines between hunks are the same in both texts.
    while (at < hunk.oldStart - 1) { outA.push(a[at]); outB.push(a[at]); at++; }
    for (const line of hunk.lines) {
      if (line.kind !== 'add') { expect(a[line.oldNo! - 1]).toBe(line.text); outA.push(line.text); at++; }
      if (line.kind !== 'del') { expect(b[line.newNo! - 1]).toBe(line.text); outB.push(line.text); }
    }
  }
  return { diff, a: [...outA, ...a.slice(at)], b: [...outB, ...a.slice(at)] };
}

describe('line diff', () => {
  test('splits lines without inventing an empty last one', () => {
    expect(splitLines('')).toEqual([]);
    expect(splitLines('a\nb\n')).toEqual(['a', 'b']);
    expect(splitLines('a\nb')).toEqual(['a', 'b']);
    expect(splitLines('a\n\n')).toEqual(['a', '']);
  });

  test('reports no hunks for equal text', () => {
    expect(diffText('a\nb\n', 'a\nb\n')).toMatchObject({ hunks: [], added: 0, removed: 0, coarse: false });
    expect(diffText('', '').hunks).toEqual([]);
  });

  test('shows changed lines with their context and numbers', () => {
    const before = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'].join('\n');
    const after = ['one', 'two', 'three', 'four', 'FIVE', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'].join('\n');
    const diff = diffText(before, after, 2);
    expect(diff.added).toBe(2);
    expect(diff.removed).toBe(1);
    // Two changes with seven unchanged lines between them stay two hunks.
    expect(diff.hunks).toHaveLength(2);
    expect(diff.hunks[0].lines.map((l) => `${l.kind[0]}${l.oldNo ?? ''}/${l.newNo ?? ''} ${l.text}`)).toEqual([
      'c3/3 three', 'c4/4 four', 'd5/ five', 'a/5 FIVE', 'c6/6 six', 'c7/7 seven',
    ]);
    expect(hunkHeader(diff.hunks[0])).toBe('@@ -3,5 +3,5 @@');
    expect(diff.hunks[1].lines.map((l) => l.text)).toEqual(['nine', 'ten', 'eleven']);
    expect(hunkHeader(diff.hunks[1])).toBe('@@ -9,2 +9,3 @@');
  });

  test('merges hunks whose context touches', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`);
    const changed = [...lines];
    changed[5] = 'five';
    changed[10] = 'ten';
    expect(diffText(lines.join('\n'), changed.join('\n'), 3).hunks).toHaveLength(1);
    expect(diffText(lines.join('\n'), changed.join('\n'), 1).hunks).toHaveLength(2);
  });

  test('handles a file that appears or disappears', () => {
    const created = diffText('', 'a\nb\n');
    expect(created).toMatchObject({ added: 2, removed: 0 });
    expect(hunkHeader(created.hunks[0])).toBe('@@ -0,0 +1,2 @@');
    expect(diffText('a\nb\n', '')).toMatchObject({ added: 0, removed: 2 });
    expect(hunkHeader(diffText('a\nb\n', '').hunks[0])).toBe('@@ -1,2 +0,0 @@');
  });

  test('reproduces both texts on random edits', () => {
    let seed = 7;
    const random = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n; };
    for (let round = 0; round < 200; round++) {
      const before = Array.from({ length: random(40) }, () => `l${random(6)}`);
      const after = before.filter(() => random(4) > 0);
      for (let k = random(5); k > 0; k--) after.splice(random(after.length + 1), 0, `n${random(5)}`);
      const { diff, a, b } = replay(before.join('\n'), after.join('\n'), random(4));
      expect(a).toEqual(before);
      expect(b).toEqual(after);
      // The edit script is minimal: its size is n + m - 2 * LCS.
      const lcs = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
      for (let i = 1; i <= before.length; i++) for (let j = 1; j <= after.length; j++) {
        lcs[i][j] = before[i - 1] === after[j - 1] ? lcs[i - 1][j - 1] + 1 : Math.max(lcs[i - 1][j], lcs[i][j - 1]);
      }
      expect(diff.added + diff.removed).toBe(before.length + after.length - 2 * lcs[before.length][after.length]);
    }
  });

  test('falls back to one block when the texts have little in common', () => {
    const before = Array.from({ length: 300 }, (_, i) => `a${i}`).join('\n');
    const after = Array.from({ length: 300 }, (_, i) => `b${i}`).join('\n');
    const diff = diffText(before, after, 3, 50);
    expect(diff.coarse).toBe(true);
    expect(diff).toMatchObject({ added: 300, removed: 300 });
    expect(diff.hunks).toHaveLength(1);
    // The same input within the limit is compared normally.
    expect(diffText(before, after, 3, 1000).coarse).toBe(false);
  });

  test('is fast on a large file with a few edits', () => {
    const lines = Array.from({ length: 60_000 }, (_, i) => `entry ${i}`);
    const changed = [...lines];
    changed[100] = 'changed';
    changed.splice(30_000, 0, 'inserted');
    const started = performance.now();
    const diff = diffText(lines.join('\n'), changed.join('\n'));
    expect(diff).toMatchObject({ added: 2, removed: 1, coarse: false });
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe('comparing layers', () => {
  const layers = [
    layer(dir('etc'), entry('etc/passwd', { size: 10 }), entry('etc/hosts'), dir('usr'), entry('usr/tool'), dir('opt'), dir('opt/app'), entry('opt/app/a.txt'), entry('link', { type: 'symlink', link: 'usr/tool', size: 0 })),
    layer(dir('etc'), entry('etc/passwd', { size: 25, mtime: 2000 }), entry('etc/new'), entry('etc/.wh.hosts'), entry('opt/.wh.app'), entry('usr/tool', { mode: 0o755 }), entry('link', { type: 'symlink', link: 'etc/new', size: 0 })),
    layer(dir('etc', { mode: 0o700 }), entry('etc/new', { size: 3 }), dir('opt'), entry('opt/app', { size: 4 })),
  ];

  const byPath = (changes: ReturnType<typeof compareLayers>['changes']) => Object.fromEntries(changes.map((c) => [c.path, `${c.status}:${c.aspects.join('+')}`]));

  test('lists what one layer adds, rewrites and removes', () => {
    const result = compareLayers(layers, 0, 1);
    expect(byPath(result.changes)).toEqual({
      'etc/hosts': 'deleted:',
      'etc/new': 'added:',
      'etc/passwd': 'modified:size+time',
      link: 'modified:target',
      'opt/app': 'deleted:',
      'opt/app/a.txt': 'deleted:',
      'usr/tool': 'modified:mode',
    });
    expect(result.counts).toEqual({ added: 1, modified: 3, deleted: 3 });
    // +10 added, -10 hosts, -10 a.txt, +15 passwd, -0 tool
    expect(result.sizeDelta).toBe(5);
  });

  test('spans several layers, with later changes winning', () => {
    const result = compareLayers(layers, 0, 2);
    expect(byPath(result.changes)).toMatchObject({
      'etc/new': 'added:',
      etc: 'modified:mode',
      'opt/app': 'modified:type+size+mode',
    });
    // opt/app/a.txt went with its directory, which came back as a file.
    expect(result.changes.find((c) => c.path === 'opt/app/a.txt')?.status).toBe('deleted');
  });

  test('reversing the layers reverses the changes', () => {
    const forward = compareLayers(layers, 0, 1);
    const backward = compareLayers(layers, 1, 0);
    expect(backward.counts).toEqual({ added: 3, modified: 3, deleted: 1 });
    expect(backward.sizeDelta).toBe(-forward.sizeDelta);
    expect(backward.changes.find((c) => c.path === 'etc/new')?.status).toBe('deleted');
    expect(backward.changes.find((c) => c.path === 'etc/hosts')?.status).toBe('added');
    expect(backward.changes.find((c) => c.path === 'etc/passwd')).toMatchObject({ status: 'modified', before: { size: 25 }, after: { size: 10 } });
  });

  test('the same layer has no changes, and a directory alone does not count', () => {
    expect(compareLayers(layers, 1, 1).changes).toEqual([]);
    // etc is listed again by layer 1 with the same attributes, so it is not a change.
    expect(compareLayers(layers, 0, 1).changes.find((c) => c.path === 'etc')).toBeUndefined();
  });

  test('keeps a file that a layer wrote again unchanged, and says so', () => {
    const rewritten = [layer(entry('a'), entry('b')), layer(entry('a'))];
    const [change] = compareLayers(rewritten, 0, 1).changes;
    expect(change).toMatchObject({ path: 'a', status: 'modified', aspects: [] });
    expect(describeChange(change)).toBe('rewritten with the same size and time');
  });

  test('orders paths so a directory comes before what is inside it', () => {
    const tree = [layer(), layer(dir('a'), entry('a/b'), entry('a-b'), entry('a.c'), dir('a/d'), entry('a/d/e'))];
    expect(compareLayers(tree, 0, 1).changes.map((c) => c.path)).toEqual(['a', 'a/b', 'a/d', 'a/d/e', 'a-b', 'a.c']);
  });
});

describe('history of a path', () => {
  const layers = [
    layer(dir('etc'), entry('etc/conf', { size: 10 }), dir('opt'), dir('opt/app'), entry('opt/app/secret', { size: 5 })),
    layer(dir('etc'), entry('etc/other')),
    layer(entry('etc/conf', { size: 30, mtime: 5 }), entry('opt/.wh.app')),
    layer(entry('etc/.wh.conf')),
    layer(entry('etc/conf', { size: 12, mtime: 9 }), dir('opt/app'), entry('opt/app/secret', { size: 5, mtime: 9 })),
  ];

  test('lists each layer that adds, rewrites or removes the path', () => {
    const { events, final } = fileHistory(layers, 'etc/conf');
    expect(events.map((e) => [e.layer, e.status])).toEqual([[0, 'added'], [2, 'modified'], [3, 'deleted'], [4, 'added']]);
    expect(events[1]).toMatchObject({ aspects: ['size', 'time'], before: { size: 10, layer: 0 }, after: { size: 30, layer: 2 } });
    expect(events[2]).toMatchObject({ before: { size: 30 }, after: null });
    expect(final).toMatchObject({ size: 12, layer: 4 });
  });

  test('sees a file leave when a directory above it is deleted', () => {
    const { events } = fileHistory(layers, 'opt/app/secret');
    expect(events.map((e) => [e.layer, e.status])).toEqual([[0, 'added'], [2, 'deleted'], [4, 'added']]);
  });

  test('is empty for a path nothing writes', () => {
    expect(fileHistory(layers, 'nope')).toEqual({ events: [], final: null });
    expect(fileHistory(layers, '')).toEqual({ events: [], final: null });
  });

  test('indexes every path that layers write or delete, leaving out directories', () => {
    const index = indexPaths([...layers, layer(entry('opt/x/.wh..wh..opq'))]);
    expect(index.get('etc/conf')).toBe(4);
    expect(index.get('opt/app')).toBe(1);
    expect(index.get('opt/app/secret')).toBe(2);
    expect(index.has('etc')).toBe(false);
    expect(index.has('opt/x/.wh..wh..opq')).toBe(false);
    expect([...index.keys()].some((k) => k.includes('.wh.'))).toBe(false);
  });

  test('searches by text, the most written first', () => {
    const index = indexPaths(layers);
    expect(searchPaths(index, 'ETC/')).toEqual({ total: 2, matches: [{ path: 'etc/conf', layers: 4 }, { path: 'etc/other', layers: 1 }] });
    expect(searchPaths(index, 'secret', 1)).toEqual({ total: 1, matches: [{ path: 'opt/app/secret', layers: 2 }] });
    expect(searchPaths(index, 'zzz').matches).toEqual([]);
    expect(searchPaths(index, '').total).toBe(index.size);
  });
});

test('describes changes in a few words', () => {
  const file = entry('f');
  expect(aspectsOf(file as never, { ...file, size: 11, mode: 0o600, uid: 5 } as never)).toEqual(['size', 'mode', 'owner']);
  expect(formatDelta(0)).toBe('0 B');
  expect(formatDelta(1500)).toBe('+1.5 kB');
  expect(formatDelta(-120)).toBe('-120 B');
  const link = { type: 'symlink', size: 0, link: '/bin/sh', mode: 0o777, mtime: 0, uid: 0, gid: 0, uname: '', gname: '', layer: 0 } as const;
  expect(describeChange({ status: 'added', before: null, after: link, aspects: [] })).toBe('symlink to /bin/sh');
  expect(describeChange({ status: 'modified', before: { ...link, size: 5, type: 'file', link: '' }, after: { ...link, size: 9, type: 'file', link: '' }, aspects: ['size', 'mode'] })).toBe('size +4 B, permissions');
});

test('tells apart what a layer file holds', () => {
  expect(classify(null)).toEqual({ kind: 'missing' });
  expect(classify({ tooLarge: true })).toEqual({ kind: 'large' });
  expect(classify({ bytes: new Uint8Array([104, 105, 0, 1]) })).toEqual({ kind: 'binary' });
  expect(classify({ bytes: new TextEncoder().encode('café\n') })).toEqual({ kind: 'text', text: 'café\n' });
});
