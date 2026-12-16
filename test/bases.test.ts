import { describe, expect, test } from 'vitest';
import { assignSteps, baseName, findBases, groupLayers, groupOfLayer, labelBase } from '../src/lib/bases';
import type { BaseRepo, HasBlob } from '../src/lib/bases';

const sha = (name: string) => `sha256:${name.padEnd(64, '0')}`;
const layer = (name: string, size = 10_000) => ({ digest: sha(name), size });
const key = (b: Pick<BaseRepo, 'registry' | 'repo'>) => `${b.registry}/${b.repo}`;
const HUB = 'registry-1.docker.io';

// A registry model: which blobs each repository holds.
function registries(held: Record<string, string[]>) {
  const calls: string[] = [];
  const has: HasBlob = async (base, digest) => {
    calls.push(`${key(base)} ${digest.slice(7, 12)}`);
    return (held[key(base)] ?? []).map(sha).includes(digest);
  };
  return { has, calls };
}

// debian (1 layer) <- buildpack-deps (3 more) <- python (1 more) <- the image (2 more).
const chain = ['d0', 'b1', 'b2', 'b3', 'p4', 'a5', 'a6'].map((n) => layer(n));
const held = {
  [`${HUB}/library/debian`]: ['d0'],
  [`${HUB}/library/buildpack-deps`]: ['d0', 'b1', 'b2', 'b3'],
  [`${HUB}/library/python`]: ['d0', 'b1', 'b2', 'b3', 'p4'],
  // Other images built on buildpack-deps hold the same prefix, plus their own layer.
  [`${HUB}/library/node`]: ['d0', 'b1', 'b2', 'b3', 'n4'],
  [`${HUB}/library/golang`]: ['d0', 'b1', 'b2', 'b3', 'g4'],
  [`${HUB}/library/ubuntu`]: ['u0'],
};
const own = { registry: 'ghcr.io', repo: 'acme/app' };

describe('finding base images', () => {
  test('names each image of the chain and what the image adds itself', async () => {
    const { has, calls } = registries(held);
    const groups = await findBases(chain, own, null, has);
    expect(groups.map((g) => [g.base && key(g.base), g.from, g.to])).toEqual([
      [`${HUB}/library/debian`, 0, 1],
      [`${HUB}/library/buildpack-deps`, 1, 4],
      [`${HUB}/library/python`, 4, 5],
      [null, 5, 7],
    ]);
    // Bisection and one probe per repository, not a request per layer and repository.
    expect(calls.length).toBeLessThan(45);
  });

  test('asks the less common foundations only when the common ones do not hold the layer', async () => {
    const common = registries(held);
    await findBases(chain, own, null, common.has);
    expect(common.calls.some((c) => c.includes('library/busybox'))).toBe(false);
    const rare = registries({ [`${HUB}/library/busybox`]: ['d0', 'b1'] });
    const groups = await findBases(chain, own, null, rare.has);
    expect(groups.map((g) => [g.base && g.base.repo, g.to])).toEqual([['library/busybox', 2], [null, 7]]);
  });

  test('returns nothing when no known repository holds the first layer', async () => {
    const { has } = registries({ [`${HUB}/library/ubuntu`]: ['u0'] });
    expect(await findBases(chain, own, null, has)).toEqual([]);
  });

  test('a repository that holds the same prefix as a more basic one is not named', async () => {
    const { has } = registries({ ...held, [`${HUB}/library/python`]: ['d0', 'b1', 'b2', 'b3'] });
    const groups = await findBases(chain, own, null, has);
    expect(groups.map((g) => g.base && g.base.repo)).toEqual(['library/debian', 'library/buildpack-deps', null]);
  });

  test('never names the repository of the image itself', async () => {
    const { has } = registries(held);
    const groups = await findBases(chain, { registry: HUB, repo: 'library/python' }, null, has);
    expect(groups.map((g) => g.base && g.base.repo)).toEqual(['library/debian', 'library/buildpack-deps', null]);
    expect(groups[2]).toMatchObject({ from: 4, to: 7 });
  });

  test('uses the base.name label, with its tag, for a repository it does not know', async () => {
    const { has } = registries({ 'ghcr.io/acme/base': ['d0', 'b1', 'b2'], [`${HUB}/library/debian`]: ['d0'] });
    const groups = await findBases(chain, own, 'ghcr.io/acme/base:1.4', has);
    expect(groups.map((g) => [g.base && baseName(g.base), g.from, g.to])).toEqual([
      ['library/debian'.replace('library/', ''), 0, 1],
      ['ghcr.io/acme/base:1.4', 1, 3],
      [null, 3, 7],
    ]);
  });

  test('ignores empty layers, which unrelated images share', async () => {
    const withEmpty = [layer('d0'), { digest: sha('empty'), size: 32 }, layer('b1'), layer('own3')];
    const { has, calls } = registries({ [`${HUB}/library/debian`]: ['d0', 'empty'], [`${HUB}/library/buildpack-deps`]: ['d0', 'empty', 'b1'] });
    const groups = await findBases(withEmpty, own, null, has);
    expect(calls.some((c) => c.endsWith('empty'))).toBe(false);
    expect(groups.map((g) => g.base && g.base.repo)).toEqual(['library/debian', 'library/buildpack-deps', null]);
    expect(await findBases([{ digest: sha('x'), size: 40 }], own, null, has)).toEqual([]);
  });

  test('leaves out repositories that hold every layer: they are built on this image, not under it', async () => {
    const { has } = registries({ ...held, [`${HUB}/library/golang`]: chain.map((l) => l.digest.slice(7, 12).replace(/0+$/, '')), [`${HUB}/library/ruby`]: ['d0', 'b1', 'b2', 'b3', 'p4', 'a5', 'a6'] });
    const groups = await findBases(chain, own, null, has);
    expect(groups.map((g) => g.base && g.base.repo)).toEqual(['library/debian', 'library/buildpack-deps', 'library/python', null]);
    expect(groups[3]).toMatchObject({ from: 5, to: 7 });
  });

  test('an image that only retags a base image shows no groups', async () => {
    const { has } = registries(held);
    expect(await findBases(chain.slice(0, 1), own, null, has)).toEqual([]);
    const groups = await findBases(chain.slice(0, 5), own, null, has);
    expect(groups.map((g) => [g.base && g.base.repo, g.to])).toEqual([['library/debian', 1], ['library/buildpack-deps', 4], [null, 5]]);
  });

  test('lets a failed lookup through and stops', async () => {
    const failing: HasBlob = async () => { throw new Error('rate limit'); };
    await expect(findBases(chain, own, null, failing)).rejects.toThrow('rate limit');
  });
});

describe('groups', () => {
  const python = { base: { registry: HUB, repo: 'library/python', tag: null }, layers: 5 };
  const debian = { base: { registry: HUB, repo: 'library/debian', tag: null }, layers: 1 };

  test('cover the layers once, in order, and cap at the layer count', () => {
    expect(groupLayers([python, debian], 8).map((g) => [g.from, g.to])).toEqual([[0, 1], [1, 5], [5, 8]]);
    expect(groupLayers([{ ...python, layers: 9 }], 5).map((g) => [g.base && g.base.repo, g.from, g.to])).toEqual([['library/python', 0, 5]]);
    expect(groupLayers([], 5)).toEqual([]);
  });

  test('read the base.name label', () => {
    expect(labelBase('docker.io/library/python:3.12')).toEqual({ registry: HUB, repo: 'library/python', tag: '3.12' });
    expect(labelBase('python:3.12-slim')).toEqual({ registry: HUB, repo: 'library/python', tag: '3.12-slim' });
    expect(labelBase('gcr.io/distroless/static@sha256:' + 'a'.repeat(64))).toMatchObject({ registry: 'gcr.io', repo: 'distroless/static', tag: null });
    expect(labelBase('scratch')).toBeNull();
    expect(labelBase('')).toBeNull();
    expect(labelBase(undefined)).toBeNull();
  });
});

describe('layers and groups', () => {
  test('finds the group of a layer, or -1 without groups', () => {
    const groups = groupLayers([{ base: { registry: HUB, repo: 'library/debian', tag: null }, layers: 2 }], 5);
    expect([0, 1, 2, 4].map((i) => groupOfLayer(groups, i))).toEqual([0, 0, 1, 1]);
    expect(groupOfLayer([], 0)).toBe(-1);
  });
});

describe('placing the steps', () => {
  const groups = [
    { base: { registry: HUB, repo: 'library/debian', tag: null }, from: 0, to: 1 },
    { base: { registry: HUB, repo: 'library/buildpack-deps', tag: null }, from: 1, to: 4 },
    { base: { registry: HUB, repo: 'library/python', tag: null }, from: 4, to: 5 },
    { base: null, from: 5, to: 6 },
  ];
  const l = (index: number, created: string) => ({ layer: { index }, created });
  const meta = (created: string) => ({ layer: null, created });

  test('a layer goes with its group, a metadata step with the image that was built closer in time', () => {
    const steps = [
      l(0, '2024-01-01T00:00:00Z'), meta('2024-01-01T00:00:00Z'), // debian and its CMD
      l(1, '2024-02-01T00:00:00Z'), l(2, '2024-02-01T00:00:00Z'), l(3, '2024-02-01T00:00:00Z'),
      meta('2024-03-01T00:00:00Z'), meta('2024-03-01T00:00:00Z'), l(4, '2024-03-01T00:00:00Z'), // python's ENV steps come before its layer
      l(5, '2024-06-01T00:00:00Z'), meta('2024-06-01T00:00:00Z'),
    ];
    expect(assignSteps(steps, groups)).toEqual([0, 0, 1, 1, 1, 2, 2, 2, 3, 3]);
  });

  test('without dates a metadata step stays with the layer before it', () => {
    const steps = [{ layer: { index: 0 } }, { layer: null }, { layer: { index: 1 } }, { layer: null }, { layer: { index: 5 } }];
    expect(assignSteps(steps, groups)).toEqual([0, 0, 1, 1, 3]);
  });

  test('a run never goes back to the earlier image once it moved on', () => {
    const steps = [l(0, '2024-01-01T00:00:00Z'), meta('2024-01-01T00:00:00Z'), meta('2024-01-02T00:00:00Z'), meta('2024-01-01T00:00:00Z'), l(1, '2024-01-02T00:00:00Z')];
    const placed = assignSteps(steps, groups);
    expect(placed).toEqual([...placed].sort((a, b) => a - b));
  });

  test('leading metadata steps go with the first layer', () => {
    expect(assignSteps([{ layer: null }, { layer: { index: 0 } }], groups)).toEqual([0, 0]);
  });
});
