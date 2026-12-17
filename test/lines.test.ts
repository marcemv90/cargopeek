import { describe, expect, test } from 'vitest';
import { clickLine, countLines, findAll, isMarked, lineOfOffset, markedRanges, markLine, NO_MARKS } from '../src/lib/lines';
import type { Marks } from '../src/lib/lines';

const plain = { shift: false, ctrl: false };
const shift = { shift: true, ctrl: false };
const ctrl = { shift: false, ctrl: true };
const click = (marks: Marks, ...steps: [number, { shift: boolean; ctrl: boolean }][]) => steps.reduce((m, [line, keys]) => clickLine(m, line, keys), marks);
const ranges = (marks: Marks) => markedRanges(marks).map((r) => [...r]);

describe('counting lines', () => {
  test('a final line break ends the last line', () => {
    expect(countLines('')).toBe(0);
    expect(countLines('a')).toBe(1);
    expect(countLines('a\n')).toBe(1);
    expect(countLines('a\nb')).toBe(2);
    expect(countLines('a\nb\n')).toBe(2);
    expect(countLines('\n')).toBe(1);
    expect(countLines('a\n\n')).toBe(2);
    expect(countLines('\n\n\n')).toBe(3);
    expect(countLines('a\r\nb\r\n')).toBe(2);
  });
});

describe('line of an offset', () => {
  test('counts the line breaks before it', () => {
    const text = 'ab\ncd\n\nef';
    expect([0, 1, 2, 3, 5, 6, 7, 8].map((n) => lineOfOffset(text, n))).toEqual([1, 1, 1, 2, 2, 3, 4, 4]);
  });
});

describe('marking lines', () => {
  test('a click marks one line, and replaces what was marked', () => {
    expect(ranges(click(NO_MARKS, [4, plain]))).toEqual([[4, 4]]);
    expect(ranges(click(NO_MARKS, [4, plain], [9, plain]))).toEqual([[9, 9]]);
  });

  test('a click on the only marked line clears it', () => {
    expect(ranges(click(NO_MARKS, [4, plain], [4, plain]))).toEqual([]);
    // But not when other lines are marked too.
    expect(ranges(click(NO_MARKS, [4, plain], [6, ctrl], [4, plain]))).toEqual([[4, 4]]);
  });

  test('Shift marks the range from the last line clicked, in both directions', () => {
    expect(ranges(click(NO_MARKS, [3, plain], [7, shift]))).toEqual([[3, 7]]);
    expect(ranges(click(NO_MARKS, [7, plain], [3, shift]))).toEqual([[3, 7]]);
  });

  test('Shift again moves the end of the range instead of adding to it', () => {
    expect(ranges(click(NO_MARKS, [3, plain], [10, shift], [6, shift]))).toEqual([[3, 6]]);
    expect(ranges(click(NO_MARKS, [5, plain], [8, shift], [2, shift]))).toEqual([[2, 5]]);
  });

  test('Shift with nothing to start from marks that line', () => {
    expect(ranges(click(NO_MARKS, [5, shift]))).toEqual([[5, 5]]);
  });

  test('Ctrl adds single lines, and takes a marked one away', () => {
    expect(ranges(click(NO_MARKS, [2, plain], [5, ctrl], [9, ctrl]))).toEqual([[2, 2], [5, 5], [9, 9]]);
    expect(ranges(click(NO_MARKS, [2, ctrl], [5, ctrl], [2, ctrl]))).toEqual([[5, 5]]);
    // A line next to another makes one range.
    expect(ranges(click(NO_MARKS, [2, plain], [3, ctrl], [4, ctrl]))).toEqual([[2, 4]]);
  });

  test('a range with Shift and single lines with Ctrl, in any order', () => {
    // The range first, the lines after.
    expect(ranges(click(NO_MARKS, [3, plain], [6, shift], [10, ctrl], [20, ctrl]))).toEqual([[3, 6], [10, 10], [20, 20]]);
    // The lines first, then a range that starts with Ctrl.
    expect(ranges(click(NO_MARKS, [20, plain], [3, ctrl], [6, shift]))).toEqual([[3, 6], [20, 20]]);
    // Single lines, then a range from the last one.
    expect(ranges(click(NO_MARKS, [2, ctrl], [30, ctrl], [35, shift]))).toEqual([[2, 2], [30, 35]]);
    // A second range next to the single lines, and the first range stays.
    expect(ranges(click(NO_MARKS, [1, plain], [3, shift], [10, ctrl], [14, shift], [12, shift]))).toEqual([[1, 3], [10, 12]]);
  });

  test('Ctrl inside a range takes that line out of it', () => {
    expect(ranges(click(NO_MARKS, [3, plain], [8, shift], [5, ctrl]))).toEqual([[3, 4], [6, 8]]);
  });

  test('Ctrl and Shift together still extend from the last line', () => {
    expect(ranges(click(NO_MARKS, [2, plain], [10, ctrl], [14, { shift: true, ctrl: true }]))).toEqual([[2, 2], [10, 14]]);
  });

  test('knows which lines are marked', () => {
    const marks = click(NO_MARKS, [3, plain], [5, shift], [9, ctrl]);
    expect([1, 2, 3, 4, 5, 6, 8, 9, 10].map((n) => isMarked(marks, n))).toEqual([false, false, true, true, true, false, false, true, false]);
    expect(isMarked(markLine(7), 7)).toBe(true);
    expect(isMarked(NO_MARKS, 1)).toBe(false);
  });

  test('does not change the marks it was given', () => {
    const before = click(NO_MARKS, [3, plain], [5, ctrl]);
    const copy = [...before.done];
    click(before, [9, ctrl], [3, ctrl]);
    expect([...before.done]).toEqual(copy);
  });

  test('a large range is cheap', () => {
    const marks = click(NO_MARKS, [1, plain], [200_000, shift]);
    expect(ranges(marks)).toEqual([[1, 200_000]]);
  });
});

describe('searching a file', () => {
  test('finds every place, without case unless asked', () => {
    expect(findAll('Foo foo FOO', 'foo', false)).toEqual([0, 4, 8]);
    expect(findAll('Foo foo FOO', 'foo', true)).toEqual([4]);
    expect(findAll('abc', '', false)).toEqual([]);
    expect(findAll('abc', 'x', false)).toEqual([]);
  });

  test('matches do not overlap', () => {
    expect(findAll('aaaa', 'aa', false)).toEqual([0, 2]);
  });

  test('the term is text, not a pattern', () => {
    expect(findAll('a.b a+b (a) [x] $1 a\\b', '.', false)).toEqual([1]);
    expect(findAll('a+b', 'a+b', false)).toEqual([0]);
    expect(findAll('f(x) f(y)', '(', false)).toEqual([1, 6]);
    expect(findAll('[x] [y]', '[', false)).toEqual([0, 4]);
    expect(findAll('a\\b', '\\', false)).toEqual([1]);
    expect(findAll('^$', '^$', false)).toEqual([0]);
  });

  test('offsets are right where changing case would change the length', () => {
    // Lower-casing this letter makes two characters; the offsets must not shift.
    expect(findAll('\u0130 x \u0130 x', 'x', false)).toEqual([2, 6]);
  });

  test('stops at the limit', () => {
    expect(findAll('a'.repeat(100), 'a', false, 10)).toHaveLength(10);
  });
});
