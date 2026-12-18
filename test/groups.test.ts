import { expect, test } from 'vitest';
import type { Finding } from '../src/lib/findings';
import { componentKey, componentsWithoutFindings, groupByComponent, groupByLayer } from '../src/lib/groups';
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
