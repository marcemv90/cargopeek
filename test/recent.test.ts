import { expect, test } from 'vitest';
import { MAX_RECENT, addRecent, forgetRecent, readRecent } from '../src/lib/recent';

const memory = (initial?: string) => {
  const data = new Map<string, string>(initial === undefined ? [] : [['cargopeek-recent', initial]]);
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};

test('the newest image comes first and shows once', () => {
  const store = memory();
  addRecent('nginx:latest', store);
  addRecent('alpine:3.20', store);
  addRecent('nginx:latest', store);
  expect(readRecent(store)).toEqual(['nginx:latest', 'alpine:3.20']);
});

test('keeps only the last few', () => {
  const store = memory();
  for (let i = 0; i < MAX_RECENT + 3; i++) addRecent(`ghcr.io/org/app:${i}`, store);
  const list = readRecent(store);
  expect(list).toHaveLength(MAX_RECENT);
  expect(list[0]).toBe(`ghcr.io/org/app:${MAX_RECENT + 2}`);
});

test('forget empties the list', () => {
  const store = memory();
  addRecent('nginx:latest', store);
  forgetRecent(store);
  expect(readRecent(store)).toEqual([]);
});

test('what storage holds is checked on the way in', () => {
  expect(readRecent(memory('not json'))).toEqual([]);
  expect(readRecent(memory('{"a":1}'))).toEqual([]);
  expect(readRecent(memory(JSON.stringify([1, null, 'nginx latest', 'nginx', 'x'.repeat(400), '<img src=x onerror=alert(1)>', 'nginx:latest', 'nginx:latest'])))).toEqual(['nginx:latest']);
});

test('a browser with no storage still works', () => {
  expect(readRecent(null)).toEqual([]);
  expect(() => addRecent('nginx:latest', null)).not.toThrow();
  const full = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('blocked'); } };
  expect(() => addRecent('nginx:latest', full)).not.toThrow();
  expect(() => forgetRecent(full)).not.toThrow();
});
