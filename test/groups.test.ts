import { expect, test } from 'vitest';
import type { Finding } from '../src/lib/findings';
import type { BaseGroup } from '../src/lib/bases';
import { componentKey, componentsWithoutFindings, countByOrigin, groupByComponent, groupByImage, groupByLayer, originOf } from '../src/lib/groups';
import type { Component } from '../src/lib/inventory';

const component = (name: string, version: string, layer: number, ecosystem = 'Debian:12'): Component =>
  ({ ecosystem, kind: 'deb', name, version, packages: [], layer });
const finding = (id: string, c: Component, fixedIn: string | null = null): Finding =>
  ({ id, cve: id, ids: [id], title: id, component: c, fixedIn, rating: null, advisory: null, fix: null });

const ssl = component('openssl', '3.0.11-1~deb12u1', 2);
const curl = component('curl', '7.88.1-10', 1);
const bash = component('bash', '5.2.15-2', 0);
const findings = [
  finding('CVE-1', ssl, '3.0.11-1~deb12u2'), finding('CVE-2', ssl, '3.0.12-1~deb12u1'), finding('CVE-3', ssl),
  finding('CVE-4', curl, '7.88.1-10+deb12u5'),
];

test('groups by component, the most affected first, with the version that settles them', () => {
  const groups = groupByComponent(findings);
  expect(groups.map((g) => [g.component?.name, g.findings.length, g.fixable, g.upgradeTo, g.layer])).toEqual([
    ['openssl', 3, 2, '3.0.12-1~deb12u1', 2],
    ['curl', 1, 1, '7.88.1-10+deb12u5', 1],
  ]);
  expect(groups[0].key).toBe(componentKey(ssl));
});

test('the version that settles a component is the highest fix, in the rules of its ecosystem', () => {
  const py = component('jinja2', '2.4.1', 3, 'PyPI');
  const [group] = groupByComponent([finding('A', py, '2.10'), finding('B', py, '2.7.2'), finding('C', py, '2.9')]);
  // "2.10" is above "2.9", which a plain text comparison would get wrong.
  expect(group.upgradeTo).toBe('2.10');
  expect(groupByComponent([finding('A', py)])[0]).toMatchObject({ fixable: 0, upgradeTo: null });
});

test('lists components without findings after the affected ones, by name', () => {
  const groups = groupByComponent(findings, [bash, component('apt', '2.6.1', 0)]);
  expect(groups.map((g) => g.component?.name)).toEqual(['openssl', 'curl', 'apt', 'bash']);
  expect(groups.at(-1)).toMatchObject({ findings: [], fixable: 0, upgradeTo: null, layer: 0 });
});

test('finds the components that no finding mentions', () => {
  expect(componentsWithoutFindings([ssl, curl, bash], findings)).toEqual([bash]);
  expect(componentsWithoutFindings([ssl], [])).toEqual([ssl]);
  // The same name at another version is another component.
  expect(componentsWithoutFindings([component('openssl', '3.0.12', 4)], findings)).toHaveLength(1);
});

test('groups by the layer that introduces the component, in build order', () => {
  const groups = groupByLayer(findings);
  expect(groups.map((g) => [g.layer, g.findings.length, g.components, g.component])).toEqual([[1, 1, 1, null], [2, 3, 1, null]]);
  const both = groupByLayer([...findings, finding('CVE-5', curl, null), finding('CVE-6', bash, null)]);
  expect(both.map((g) => [g.layer, g.findings.length, g.components])).toEqual([[0, 1, 1], [1, 2, 1], [2, 3, 1]]);
  expect(groupByLayer([])).toEqual([]);
});

// debian holds layers 0 and 1, python layer 2, and this image what is above.
const debian: BaseGroup = { base: { registry: 'registry-1.docker.io', repo: 'library/debian', tag: null }, from: 0, to: 2 };
const python: BaseGroup = { base: { registry: 'registry-1.docker.io', repo: 'library/python', tag: null }, from: 2, to: 3 };
const mine: BaseGroup = { base: null, from: 3, to: 5 };
const chain = [debian, python, mine];

test('says which image of the chain a layer comes from, and never loses one', () => {
  expect([0, 1, 2, 3, 4].map((layer) => originOf(chain, layer))).toEqual([debian, debian, python, mine, mine]);
  // A layer past the end is counted with the last image, this one.
  expect(originOf(chain, 9)).toBe(mine);
});

test('groups by image in build order, with the images that have nothing too', () => {
  const lib = component('libfoo', '1.0', 3, 'PyPI');
  const groups = groupByImage([...findings, finding('CVE-9', lib, '1.1')], chain, [ssl, curl, bash, lib]);
  expect(groups.map((g) => [g.origin.base?.repo ?? null, g.findings.map((f) => f.id), g.checked, g.fixable, g.layer, g.key])).toEqual([
    ['library/debian', ['CVE-4'], 2, 1, 0, 'image:0'],
    ['library/python', ['CVE-1', 'CVE-2', 'CVE-3'], 1, 2, 2, 'image:2'],
    [null, ['CVE-9'], 1, 1, 3, 'image:3'],
  ]);
  // A clean base image is a group with no findings, not a missing one.
  const clean = groupByImage([finding('CVE-9', lib)], chain, [ssl, curl, bash, lib]);
  expect(clean.map((g) => g.findings.length)).toEqual([0, 0, 1]);
  expect(groupByImage([], [], [ssl])).toEqual([]);
});

test('an image with no checked component is told apart from a clean one', () => {
  const [base, middle, own] = groupByImage([], chain, [bash]);
  expect([base.checked, middle.checked, own.checked]).toEqual([1, 0, 0]);
});

test('counts what comes from a base image, what has a fix there, and what is this image', () => {
  const lib = component('libfoo', '1.0', 4, 'PyPI');
  const list = [...findings, finding('CVE-9', lib, '1.1'), finding('CVE-10', lib)];
  // openssl (layer 2) and curl (layer 1) are base images; libfoo (layer 4) is this image.
  expect(countByOrigin(list, chain)).toEqual({ base: 4, baseFixable: 3, own: 2 });
  expect(countByOrigin(list, [])).toEqual({ base: 0, baseFixable: 0, own: 0 });
});
