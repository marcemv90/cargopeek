// The findings of a scan seen by component or by layer. Pure, so the tab and
// the tests share it.
import { groupOfLayer } from './bases';
import type { BaseGroup } from './bases';
import type { Finding } from './findings';
import type { Component } from './inventory';
import { countSeverities, rank, SEVERITIES } from './severity';
import type { Severity, SeverityCounts } from './severity';
import { compareVersions } from './versions';

export type GroupBy = 'vulnerability' | 'component' | 'layer' | 'image';

export interface FindingGroup {
  key: string;
  // The component of a component group, null for a layer group.
  component: Component | null;
  // 0-based index of the layer that introduces what the group holds: the first
  // layer with the exact version of the component.
  layer: number;
  findings: Finding[];
  // Distinct components with findings.
  components: number;
  // Findings that have a known fix, and the lowest version of a component
  // group that settles all of those at once (the highest of their fixes).
  fixable: number;
  upgradeTo: string | null;
  // The worst severity among the findings (null when none is rated) and how many there are of each.
  worst: Severity | null;
  counts: SeverityCounts;
}

export const componentKey = (c: Pick<Component, 'ecosystem' | 'name' | 'version'>): string => `${c.ecosystem}\0${c.name}\0${c.version}`;

function describe(key: string, component: Component | null, layer: number, findings: Finding[]): FindingGroup {
  const fixes = findings.flatMap((f) => (f.fixedIn === null ? [] : [f.fixedIn]));
  // Fixes of one component are versions of the same package, so they order.
  const upgradeTo = component && fixes.length
    ? fixes.reduce((best, fix) => (compareVersions(component.ecosystem, fix, best) > 0 ? fix : best))
    : null;
  const counts = countSeverities(findings.map((f) => f.rating));
  return {
    key, component, layer, findings, components: new Set(findings.map((f) => componentKey(f.component))).size, fixable: fixes.length, upgradeTo,
    worst: SEVERITIES.find((level) => counts[level] > 0) ?? null, counts,
  };
}

// One group per component with findings, the most serious first (the worst severity,
// then the most findings). `clean` are
// components that have no finding at all (see componentsWithoutFindings); they
// go at the end.
export function groupByComponent(findings: Finding[], clean: Component[] = []): FindingGroup[] {
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    const key = componentKey(finding.component);
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }
  const affected = [...groups.values()]
    .map((list) => describe(componentKey(list[0].component), list[0].component, list[0].component.layer, list))
    .sort((a, b) => rank(b.worst) - rank(a.worst) || b.findings.length - a.findings.length || a.component!.name.localeCompare(b.component!.name));
  const none = [...clean]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => describe(componentKey(c), c, c.layer, []));
  return [...affected, ...none];
}

// One group per layer that introduces a vulnerable component, in build order.
export function groupByLayer(findings: Finding[]): FindingGroup[] {
  const groups = new Map<number, Finding[]>();
  for (const finding of findings) groups.set(finding.component.layer, [...(groups.get(finding.component.layer) ?? []), finding]);
  return [...groups]
    .sort(([a], [b]) => a - b)
    .map(([layer, list]) => describe(`layer:${layer}`, null, layer, list));
}

// Components of the inventory that no finding mentions.
export function componentsWithoutFindings(components: Component[], findings: Finding[]): Component[] {
  const affected = new Set(findings.map((f) => componentKey(f.component)));
  return components.filter((c) => !affected.has(componentKey(c)));
}

// Which image of the chain a layer comes from, by position. The groups cover every layer,
// but a layer outside them is counted with the last one (this image), never lost.
const originIndex = (origins: readonly BaseGroup[], layer: number): number => {
  const i = groupOfLayer(origins, layer);
  return i === -1 ? origins.length - 1 : i;
};

// The image a layer comes from: a known base image, or this image itself (`base` null).
export const originOf = (origins: readonly BaseGroup[], layer: number): BaseGroup => origins[originIndex(origins, layer)];

// A group of the image view: what one image of the chain (a base image, or this one)
// brings in. It is there with no findings too, so a clean base image is seen as clean.
export interface ImageGroup extends FindingGroup {
  origin: BaseGroup;
  // Components in this image's layers that the scan could check: with none, "no
  // vulnerabilities" would say nothing.
  checked: number;
}

// One group per image of the chain, in build order (the base first, this image last).
// `components` are all the components of the scan, to tell a clean image from an empty one.
export function groupByImage(findings: readonly Finding[], origins: readonly BaseGroup[], components: readonly Component[]): ImageGroup[] {
  return origins.map((origin, i) => ({
    ...describe(`image:${origin.from}`, null, origin.from, findings.filter((f) => originIndex(origins, f.component.layer) === i)),
    origin,
    checked: components.filter((c) => originIndex(origins, c.layer) === i).length,
  }));
}

export interface OriginCounts {
  // Findings that come from a base image, and how many of those have a known fix.
  base: number;
  baseFixable: number;
  // Findings that come from this image's own steps.
  own: number;
}

export function countByOrigin(findings: readonly Finding[], origins: readonly BaseGroup[]): OriginCounts {
  const out: OriginCounts = { base: 0, baseFixable: 0, own: 0 };
  if (!origins.length) return out;
  for (const f of findings) {
    if (originOf(origins, f.component.layer).base === null) {
      out.own += 1;
    } else {
      out.base += 1;
      if (f.fixedIn !== null) out.baseFixable += 1;
    }
  }
  return out;
}
