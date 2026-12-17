import { describe, expect, it } from 'vitest';
import { pairLayers } from '../src/lib/pair';
import type { OwnedStep, PairSide } from '../src/lib/pair';
import { parseRef } from '../src/lib/ref';

const ref = (tag: string) => parseRef(`example.com/team/app:${tag}`)!;
const owner = (digest: string, number: number, size = 100): OwnedStep => ({
  op: 'RUN', args: digest, number, layer: { mediaType: 'x', digest, size, index: number - 1 },
});
const side = (tag: string, digests: string[]): PairSide => ({ image: ref(tag), owners: digests.map((d, i) => owner(d, i + 1)) });

describe('pairLayers', () => {
  it('lists a shared layer once and maps both images to it', () => {
    const pair = pairLayers(side('1', ['base', 'lib', 'app1']), side('2', ['base', 'lib', 'app2']));
    expect(pair.units.map((u) => u.layer.digest)).toEqual(['base', 'lib', 'app1', 'app2']);
    expect(pair.of).toEqual([[0, 1, 2], [0, 1, 3]]);
    expect(pair.shared).toBe(2);
    expect(pair.steps.map((s) => s.number)).toEqual([1, 2, 3, 4]);
    expect(pair.units[3].image.tag).toBe('2');
  });

  it('counts nothing shared for different images, and everything for the same one', () => {
    expect(pairLayers(side('1', ['a']), side('2', ['b'])).shared).toBe(0);
    const same = pairLayers(side('1', ['a', 'b']), side('1', ['a', 'b']));
    expect(same.shared).toBe(2);
    expect(same.units).toHaveLength(2);
  });

  it('keeps a layer one image repeats as one unit, counted once', () => {
    // The empty layer of a build step appears several times in one image.
    const pair = pairLayers(side('1', ['empty', 'x', 'empty']), side('2', ['empty', 'y']));
    expect(pair.units.map((u) => u.layer.digest)).toEqual(['empty', 'x', 'y']);
    expect(pair.of).toEqual([[0, 1, 0], [0, 2]]);
    expect(pair.shared).toBe(1);
  });

  it('handles an image with no layers', () => {
    const pair = pairLayers(side('1', []), side('2', ['a']));
    expect(pair.of).toEqual([[], [0]]);
    expect(pair.shared).toBe(0);
  });
});
