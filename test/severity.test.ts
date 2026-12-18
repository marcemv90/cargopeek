import { describe, expect, test } from 'vitest';
import { buildFindings, sortFindings } from '../src/lib/findings';
import type { Finding } from '../src/lib/findings';
import { componentKey, groupByComponent, groupByLayer } from '../src/lib/groups';
import { parseVuln } from '../src/lib/osv';
import { countSeverities, cvss2, cvss3, describeRating, levelOfScore, levelOfWord, ratingOf, worst } from '../src/lib/severity';
import type { Rating } from '../src/lib/severity';
import type { Component } from '../src/lib/inventory';

describe('CVSS 3 base scores', () => {
  // Scores published by FIRST and NVD for well-known vectors.
  const cases: [string, number][] = [
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 9.8],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H', 10],
    ['CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H', 8.8],
    ['CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H', 7.8],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N', 6.1],
    ['CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:L/A:N', 5.4],
    ['CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N', 3.1],
    ['CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H', 7.5],
    ['CVSS:3.1/AV:P/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N', 1.6],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N', 0],
  ];
  test.each(cases)('%s scores %s', (vector, score) => {
    expect(cvss3(vector)).toBe(score);
  });

  test('ignores temporal and environmental metrics, and rejects what is not a base vector', () => {
    expect(cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/E:P/RL:O/RC:C')).toBe(9.8);
    for (const bad of ['', 'x', 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H', 'CVSS:3.1/AV:X/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
      'CVSS:3.1/AV:N/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:Z/C:H/I:H/A:H', 'CVSS:3.2/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 'CVSS:3.1/AV/AC:L']) {
      expect(cvss3(bad), bad).toBeNull();
    }
  });
});

describe('CVSS 2 base scores', () => {
  test.each<[string, number]>([
    ['AV:N/AC:L/Au:N/C:P/I:P/A:P', 7.5],
    ['AV:N/AC:L/Au:N/C:C/I:C/A:C', 10],
    ['AV:L/AC:L/Au:N/C:P/I:N/A:N', 2.1],
    ['AV:N/AC:M/Au:N/C:N/I:P/A:N', 4.3],
    ['AV:N/AC:L/Au:N/C:N/I:N/A:N', 0],
  ])('%s scores %s', (vector, score) => {
    expect(cvss2(vector)).toBe(score);
  });
  test('rejects what is not a 2.0 vector', () => {
    for (const bad of ['', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 'AV:N/AC:L/Au:N/C:P/I:P', 'AV:N/AC:L/Au:Q/C:P/I:P/A:P']) expect(cvss2(bad), bad).toBeNull();
  });
});

test('bands and words', () => {
  expect([0, 0.1, 3.9, 4, 6.9, 7, 8.9, 9, 10].map(levelOfScore)).toEqual([null, 'low', 'low', 'medium', 'medium', 'high', 'high', 'critical', 'critical']);
  expect(['CRITICAL', 'High', 'important', 'MODERATE', 'medium', 'low', 'Negligible', 'unimportant', 'minor'].map(levelOfWord)).toEqual(['critical', 'high', 'high', 'medium', 'medium', 'low', 'low', 'low', 'low']);
  for (const nothing of ['', 'not yet assigned', 'end-of-life', 'unknown', 'untriaged', 'none', '<script>']) expect(levelOfWord(nothing), nothing).toBeNull();
});

// The shapes advisory databases write, as OSV serves them.
describe('the rating of a record', () => {
  const ghsa = {
    id: 'GHSA-xxxx-yyyy-zzzz',
    severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }],
    database_specific: { severity: 'CRITICAL', cwe_ids: ['CWE-79'], github_reviewed: true },
  };

  test('a GitHub advisory: the word sets the level and the vector gives the score', () => {
    expect(ratingOf(ghsa)).toEqual({ level: 'critical', score: 9.8, source: 'CVSS 3.1' });
  });

  test('a GitHub advisory with only a word', () => {
    expect(ratingOf({ id: 'x', database_specific: { severity: 'MODERATE' } })).toEqual({ level: 'medium', score: null, source: 'Advisory database' });
  });

  test('only a CVSS 3 vector, only a CVSS 2 vector, the worst of several', () => {
    expect(ratingOf({ id: 'x', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:L/A:N' }] })).toEqual({ level: 'medium', score: 5.4, source: 'CVSS 3.1' });
    expect(ratingOf({ id: 'x', severity: [{ type: 'CVSS_V2', score: 'AV:N/AC:L/Au:N/C:P/I:P/A:P' }] })).toEqual({ level: 'high', score: 7.5, source: 'CVSS 2.0' });
    expect(ratingOf({ id: 'x', severity: [
      { type: 'CVSS_V2', score: 'AV:N/AC:L/Au:N/C:P/I:N/A:N' },
      { type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' },
    ] })).toMatchObject({ level: 'critical', score: 9.8 });
  });

  test('a score written as a number, and a vector of a kind we do not read', () => {
    expect(ratingOf({ id: 'x', severity: [{ type: 'CVSS_V3', score: '7.5' }] })).toMatchObject({ level: 'high', score: 7.5 });
    expect(ratingOf({ id: 'x', severity: [{ type: 'CVSS_V3', score: '99' }] })).toBeNull();
    // CVSS 4.0 alone: unrated, not guessed.
    expect(ratingOf({ id: 'x', severity: [{ type: 'CVSS_V4', score: 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N' }] })).toBeNull();
    // ...but its word is still read.
    expect(ratingOf({ id: 'x', severity: [{ type: 'CVSS_V4', score: 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N' }], database_specific: { severity: 'HIGH' } }))
      .toEqual({ level: 'high', score: null, source: 'Advisory database' });
  });

  test('Ubuntu priority and Debian urgency', () => {
    expect(ratingOf({ id: 'UBUNTU-CVE-2024-1', severity: [{ type: 'Ubuntu', score: 'medium' }] })).toEqual({ level: 'medium', score: null, source: 'Ubuntu' });
    expect(ratingOf({ id: 'DEBIAN-CVE-2024-1', affected: [{ package: { name: 'x' }, ecosystem_specific: { urgency: 'high' } }] })).toEqual({ level: 'high', score: null, source: 'Debian urgency' });
    expect(ratingOf({ id: 'DEBIAN-CVE-2024-1', affected: [{ package: { name: 'x' }, ecosystem_specific: { urgency: 'not yet assigned' } }] })).toBeNull();
    expect(ratingOf({ id: 'DEBIAN-CVE-2024-1', affected: [{ package: { name: 'x' }, ecosystem_specific: { urgency: 'unimportant' } }] })).toMatchObject({ level: 'low' });
  });

  test('records with nothing, and hostile values, are unrated and never throw', () => {
    expect(ratingOf({ id: 'x' })).toBeNull();
    expect(ratingOf({ id: 'x', severity: 'high', database_specific: 'HIGH', affected: 'x' })).toBeNull();
    expect(ratingOf({ id: 'x', severity: [null, 5, [], { type: 'CVSS_V3' }, { type: 5, score: 'x' }, { type: 'CVSS_V3', score: { a: 1 } }], database_specific: { severity: { level: 'high' } } })).toBeNull();
    expect(ratingOf({ id: 'x', database_specific: { severity: '<img src=x onerror=alert(1)>' } })).toBeNull();
  });

  test('parseVuln carries it, and what it carries is a plain value', () => {
    const record = parseVuln({ ...ghsa, modified: '2024-01-01T00:00:00Z' });
    expect(record?.rating).toEqual({ level: 'critical', score: 9.8, source: 'CVSS 3.1' });
    expect(parseVuln({ id: 'y' })?.rating).toBeNull();
    // The record keeps no copy of what it was read from.
    expect(JSON.stringify(record)).not.toContain('github_reviewed');
  });
});

describe('severity in findings', () => {
  const component = (name: string, layer = 0): Component => ({ ecosystem: 'npm', kind: 'npm', name, version: '1.0.0', packages: [], layer });
  const rec = (id: string, rating: Rating | null, aliases: string[] = []) => ({
    id, modified: '', aliases, summary: id, details: '', references: [], withdrawn: false, rating,
    affected: [{ ecosystem: 'npm', name: 'lib', ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '2.0.0' }] }] }],
  });
  const high: Rating = { level: 'high', score: 7.5, source: 'CVSS 3.1' };
  const low: Rating = { level: 'low', score: null, source: 'Ubuntu' };

  test('a finding takes the worst rating of the records merged into it', () => {
    const [finding] = buildFindings(component('lib'), [rec('GHSA-aaaa-bbbb-cccc', low, ['CVE-2024-0001']), rec('CVE-2024-0001', high)]);
    expect(finding.rating).toEqual(high);
    expect(buildFindings(component('lib'), [rec('CVE-2024-0002', null)])[0].rating).toBeNull();
    expect(worst([null, low, null])).toEqual(low);
    expect(worst([])).toBeNull();
  });

  const finding = (id: string, rating: Rating | null, name = 'lib'): Finding =>
    ({ id, cve: id.startsWith('CVE') ? id : null, ids: [id], title: id, component: component(name), fixedIn: null, rating, advisory: null, fix: null });

  test('findings come most serious first, then by score, then newest', () => {
    const list = [
      finding('CVE-2020-0001', null), finding('CVE-2024-0002', low), finding('CVE-2019-0003', { level: 'critical', score: 9.1, source: 'CVSS 3.1' }),
      finding('CVE-2018-0004', high), finding('CVE-2023-0005', { level: 'critical', score: 9.8, source: 'CVSS 3.1' }), finding('CVE-2024-0006', { level: 'high', score: 8.1, source: 'CVSS 3.1' }),
    ];
    expect(sortFindings(list).map((f) => f.id)).toEqual(['CVE-2023-0005', 'CVE-2019-0003', 'CVE-2024-0006', 'CVE-2018-0004', 'CVE-2024-0002', 'CVE-2020-0001']);
    // With no rating anywhere the order is the one it always had: newest first.
    expect(sortFindings([finding('CVE-2019-0001', null), finding('CVE-2024-0001', null)]).map((f) => f.id)).toEqual(['CVE-2024-0001', 'CVE-2019-0001']);
  });

  test('counts and groups carry the worst level', () => {
    const list = [finding('CVE-2024-0001', low, 'a'), finding('CVE-2024-0002', high, 'a'), finding('CVE-2024-0003', null, 'b'), finding('CVE-2024-0004', { level: 'critical', score: 9.8, source: 'CVSS 3.1' }, 'c')];
    expect(countSeverities(list.map((f) => f.rating))).toEqual({ critical: 1, high: 1, medium: 0, low: 1, unrated: 1 });
    const groups = groupByComponent(list);
    // The component with the worst finding first, then the one with more findings.
    expect(groups.map((g) => g.component!.name)).toEqual(['c', 'a', 'b']);
    expect(groups.map((g) => g.worst)).toEqual(['critical', 'high', null]);
    expect(groups[1].counts).toMatchObject({ high: 1, low: 1 });
    expect(groupByLayer(list)[0].worst).toBe('critical');
    expect(componentKey(component('a'))).toContain('a');
  });

  test('describes a rating for a tooltip', () => {
    expect(describeRating(high)).toBe('High (7.5, CVSS 3.1)');
    expect(describeRating(low)).toBe('Low (from Ubuntu)');
    expect(describeRating(null)).toMatch(/no severity rating/);
  });
});
