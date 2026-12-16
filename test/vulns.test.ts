import { expect, test, vi } from 'vitest';
import { buildFindings, cvesOf, fixedVersion, sortFindings, titleOf } from '../src/lib/findings';
import type { Finding } from '../src/lib/findings';
import type { Component } from '../src/lib/inventory';
import { createOsvClient, loadRecords, parseVuln } from '../src/lib/osv';
import type { OsvClient, VulnCache, VulnRecord } from '../src/lib/osv';
import { scanComponents } from '../src/lib/scan';
import { cveLink, externalUrl, nvdLink, osvLink, recordLink, remediationLink } from '../src/links';

const component = (over: Partial<Component> = {}): Component =>
  ({ ecosystem: 'Debian:12', kind: 'deb', name: 'openssl', version: '3.0.11-1~deb12u1', packages: ['libssl3'], layer: 0, ...over });

const record = (over: Partial<VulnRecord> = {}): VulnRecord => ({
  id: 'DEBIAN-CVE-2023-5678', modified: '2024-01-01T00:00:00Z', aliases: ['CVE-2023-5678'], summary: '', details: '', references: [],
  affected: [{ ecosystem: 'Debian:12', name: 'openssl', ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '3.0.11-1~deb12u2' }] }] }],
  withdrawn: false, ...over,
});

test('copies only the fields it knows from an OSV record', () => {
  const parsed = parseVuln({
    id: 'GHSA-aaaa-bbbb-cccc', modified: '2024-02-02T00:00:00Z', aliases: ['CVE-2024-1', 7], upstream: ['CVE-2024-2'], summary: ' A bug ',
    details: 'Long', severity: [{ type: 'CVSS_V3', score: 'x' }], evil: '<script>', withdrawn: '2024-03-03T00:00:00Z',
    references: [{ type: 'FIX', url: 'https://example.com/fix' }, { type: 'WEB' }, 'junk'],
    affected: [{ package: { ecosystem: 'npm', name: 'x' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '1.2.3', extra: 1 }, {}] }] }, { notapackage: true }],
  });
  expect(parsed).toEqual({
    id: 'GHSA-aaaa-bbbb-cccc', modified: '2024-02-02T00:00:00Z', aliases: ['CVE-2024-1', 'CVE-2024-2'], summary: 'A bug', details: 'Long',
    references: [{ type: 'FIX', url: 'https://example.com/fix' }],
    affected: [{ ecosystem: 'npm', name: 'x', ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '1.2.3' }] }] }],
    withdrawn: true,
  });
  expect(parseVuln(null)).toBeNull();
  expect(parseVuln({ summary: 'no id' })).toBeNull();
});

test('finds the CVEs among the ids of a record', () => {
  expect(cvesOf(record())).toEqual(['CVE-2023-5678']);
  expect(cvesOf(record({ id: 'CVE-2020-1234', aliases: [] }))).toEqual(['CVE-2020-1234']);
  expect(cvesOf(record({ id: 'GHSA-x', aliases: ['PYSEC-1'] }))).toEqual([]);
  // A distribution advisory lists its CVEs once, and its own DEBIAN-CVE ids are not CVEs.
  expect(cvesOf(record({ id: 'DSA-1819-1', aliases: ['CVE-2008-1768', 'DEBIAN-CVE-2008-1768', 'CVE-2008-1769', 'CVE-2008-1768'] }))).toEqual(['CVE-2008-1768', 'CVE-2008-1769']);
});

test('picks the version that fixes the installed one', () => {
  const branches = record({
    affected: [{ ecosystem: 'npm', name: 'lodash', ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '1.9.1' }, { introduced: '2.0.0' }, { fixed: '2.3.4' }] }] }],
  });
  const npm = (version: string) => component({ ecosystem: 'npm', kind: 'npm', name: 'lodash', version, packages: [] });
  expect(fixedVersion(branches, npm('1.5.0'))).toBe('1.9.1');
  expect(fixedVersion(branches, npm('2.1.0'))).toBe('2.3.4');
  expect(fixedVersion(branches, npm('2.3.4'))).toBeNull();
  expect(fixedVersion(branches, npm('3.0.0'))).toBeNull();
  // The record is about another package, or has no fix yet.
  expect(fixedVersion(branches, npm('1.5.0') && component())).toBeNull();
  expect(fixedVersion(record({ affected: [{ ecosystem: 'Debian:12', name: 'openssl', ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }] }] }] }), component())).toBeNull();
  // Commit ranges say nothing about versions.
  expect(fixedVersion(record({ affected: [{ ecosystem: 'Debian:12', name: 'openssl', ranges: [{ type: 'GIT', events: [{ fixed: 'a1b2c3' }] }] }] }), component())).toBeNull();
});

test('compares fixes with the rules of the ecosystem', () => {
  // Debian: "~deb12u2" is newer than "~deb12u1", and "+b1" does not matter.
  expect(fixedVersion(record(), component())).toBe('3.0.11-1~deb12u2');
  expect(fixedVersion(record(), component({ version: '3.0.11-1~deb12u2' }))).toBeNull();
  expect(fixedVersion(record(), component({ version: '3.0.11-1~deb12u2+b1' }))).toBeNull();
  // Ubuntu's long-term releases are written with and without ":LTS".
  const ubuntu = record({ affected: [{ ecosystem: 'Ubuntu:22.04', name: 'openssl', ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '3.0.2-0ubuntu1.16' }] }] }] });
  expect(fixedVersion(ubuntu, component({ ecosystem: 'Ubuntu:22.04:LTS', version: '3.0.2-0ubuntu1.15' }))).toBe('3.0.2-0ubuntu1.16');
  expect(fixedVersion(ubuntu, component({ ecosystem: 'Ubuntu:20.04:LTS', version: '3.0.2-0ubuntu1.15' }))).toBeNull();
  // PyPI names match without regard to case and separators.
  const py = record({ affected: [{ ecosystem: 'PyPI', name: 'Typing_Extensions', ranges: [{ type: 'ECOSYSTEM', events: [{ fixed: '4.0.0rc1' }] }] }] });
  expect(fixedVersion(py, component({ ecosystem: 'PyPI', kind: 'pypi', name: 'typing-extensions', version: '3.9' }))).toBe('4.0.0rc1');
});

test('titles come from the summary or the first sentence of the details', () => {
  expect(titleOf(record({ summary: 'Heap overflow in libwebp' }))).toBe('Heap overflow in libwebp');
  expect(titleOf(record({ details: 'Issue summary: Processing a malformed input could crash. More text here.\n\nSecond paragraph.' }))).toBe('Issue summary: Processing a malformed input could crash.');
  expect(titleOf(record({ details: 'No full stop here' }))).toBe('No full stop here');
  expect(titleOf(record({ details: 'x'.repeat(400) })).length).toBe(160);
  expect(titleOf(record({ details: 'x'.repeat(400) })).endsWith('...')).toBe(true);
  expect(titleOf(record())).toBe('');
});

test('merges the records of one CVE and skips withdrawn ones', () => {
  const dsa = record({ id: 'DSA-5551-1', aliases: ['CVE-2023-5678'], summary: 'openssl security update', references: [{ type: 'ADVISORY', url: 'https://www.debian.org/security/2023/dsa-5551' }] });
  const cve = record({ details: 'Issue summary: Generating excessively long X9.42 DH keys. Impact summary: slow.', references: [{ type: 'FIX', url: 'https://example.com/commit' }] });
  const other = record({ id: 'DEBIAN-CVE-2023-0001', aliases: ['CVE-2023-0001'], summary: 'Other', affected: [] });
  const gone = record({ id: 'DEBIAN-CVE-2023-0002', aliases: ['CVE-2023-0002'], withdrawn: true });
  const findings = buildFindings(component(), [cve, dsa, other, gone]);
  expect(findings.map((f) => f.id).sort()).toEqual(['CVE-2023-0001', 'CVE-2023-5678']);
  const merged = findings.find((f) => f.id === 'CVE-2023-5678')!;
  expect(merged).toMatchObject({ cve: 'CVE-2023-5678', title: 'Issue summary: Generating excessively long X9.42 DH keys.', fixedIn: '3.0.11-1~deb12u2', advisory: 'https://www.debian.org/security/2023/dsa-5551', fix: 'https://example.com/commit' });
  expect(merged.ids.sort()).toEqual(['CVE-2023-5678', 'DEBIAN-CVE-2023-5678', 'DSA-5551-1']);
  expect(findings.find((f) => f.id === 'CVE-2023-0001')?.fixedIn).toBeNull();
});

test('keeps records without a CVE under their own id', () => {
  const [finding] = buildFindings(component({ ecosystem: 'npm', kind: 'npm', name: 'x', version: '1.0.0', packages: [] }), [record({ id: 'GHSA-aaaa-bbbb-cccc', aliases: [], summary: 'Bad', affected: [] })]);
  expect(finding).toMatchObject({ id: 'GHSA-aaaa-bbbb-cccc', cve: null });
});

// DSAs and USNs bundle several CVEs. The advisory counts for each of them, but
// the title and ids of a CVE come from its own record.
test('a bundling advisory counts for every CVE it covers', () => {
  const vlc = component({ name: 'vlc', version: '0.8.6-1', packages: [] });
  const affected = [{ ecosystem: 'Debian:12', name: 'vlc', ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '0.8.6-5' }] }] }];
  const dsa = record({
    id: 'DSA-1819-1', aliases: ['CVE-2008-1768', 'DEBIAN-CVE-2008-1768', 'CVE-2008-1769', 'DEBIAN-CVE-2008-1769'], summary: 'vlc - several vulnerabilities', affected,
    references: [{ type: 'ADVISORY', url: 'https://www.debian.org/security/2008/dsa-1819' }],
  });
  const own = record({ id: 'DEBIAN-CVE-2008-1768', aliases: ['CVE-2008-1768'], details: 'Multiple integer overflows in VLC allow remote code execution. Other text.', affected: [{ ...affected[0], ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }] }] }] });
  const findings = buildFindings(vlc, [dsa, own]);
  expect(findings.map((f) => f.id).sort()).toEqual(['CVE-2008-1768', 'CVE-2008-1769']);
  const first = findings.find((f) => f.id === 'CVE-2008-1768')!;
  // Its own record titles it, and the DSA still supplies the fix.
  expect(first).toMatchObject({ title: 'Multiple integer overflows in VLC allow remote code execution.', fixedIn: '0.8.6-5', advisory: 'https://www.debian.org/security/2008/dsa-1819' });
  expect(first.ids.sort()).toEqual(['CVE-2008-1768', 'DEBIAN-CVE-2008-1768', 'DSA-1819-1']);
  // With no record of its own, the DSA is all there is.
  expect(findings.find((f) => f.id === 'CVE-2008-1769')).toMatchObject({ title: 'vlc - several vulnerabilities', fixedIn: '0.8.6-5', ids: ['CVE-2008-1769', 'DSA-1819-1'] });
});

test('sorts the newest CVE first', () => {
  const f = (id: string, name = 'a') => ({ id, cve: id.startsWith('CVE') ? id : null, component: component({ name }) }) as unknown as Finding;
  const sorted = sortFindings([f('CVE-2019-9999'), f('GHSA-c2fh-m6xr-w3jq'), f('CVE-2023-1000000'), f('CVE-2023-5678'), f('CVE-2023-0001')]);
  expect(sorted.map((x) => x.id)).toEqual(['CVE-2023-1000000', 'CVE-2023-5678', 'CVE-2023-0001', 'CVE-2019-9999', 'GHSA-c2fh-m6xr-w3jq']);
});

// A stand-in for fetch that answers like OSV.
function fakeOsv(handler: (url: string, body: unknown) => { status?: number; json?: unknown } | Error) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const reply = handler(String(url), init?.body ? JSON.parse(String(init.body)) : undefined);
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.json ?? {}), { status: reply.status ?? 200 });
  });
}
const noWait = async () => {};

test('asks OSV in batches and follows page tokens', async () => {
  const calls: unknown[] = [];
  const fetchFn = fakeOsv((_url, body) => {
    calls.push(body);
    const queries = (body as { queries: { package: { name: string }; page_token?: string }[] }).queries;
    return { json: { results: queries.map((q) => {
      if (q.package.name === 'big') return q.page_token ? { vulns: [{ id: 'B2', modified: 'm' }] } : { vulns: [{ id: 'B1', modified: 'm' }], next_page_token: 'next' };
      return q.package.name === 'clean' ? {} : { vulns: [{ id: 'A', modified: 'm' }] };
    }) } };
  });
  const client = createOsvClient({ fetch: fetchFn as unknown as typeof fetch, sleep: noWait });
  const hits = await client.queryBatch([
    { ecosystem: 'npm', name: 'a', version: '1' }, { ecosystem: 'npm', name: 'big', version: '1' }, { ecosystem: 'npm', name: 'clean', version: '1' },
  ]);
  expect(hits.map((h) => h.map((x) => x.id))).toEqual([['A'], ['B1', 'B2'], []]);
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(fetchFn.mock.calls[0][0]).toBe('https://api.osv.dev/v1/querybatch');
  expect(calls[0]).toEqual({ queries: [
    { package: { name: 'a', ecosystem: 'npm' }, version: '1' }, { package: { name: 'big', ecosystem: 'npm' }, version: '1' }, { package: { name: 'clean', ecosystem: 'npm' }, version: '1' },
  ] });
  expect(calls[1]).toEqual({ queries: [{ package: { name: 'big', ecosystem: 'npm' }, version: '1', page_token: 'next' }] });
});

test('splits large batches', async () => {
  const fetchFn = fakeOsv((_, body) => ({ json: { results: (body as { queries: unknown[] }).queries.map(() => ({})) } }));
  const client = createOsvClient({ fetch: fetchFn as unknown as typeof fetch, sleep: noWait });
  const queries = Array.from({ length: 1200 }, (_, i) => ({ ecosystem: 'npm', name: `p${i}`, version: '1' }));
  expect(await client.queryBatch(queries)).toHaveLength(1200);
  expect(fetchFn).toHaveBeenCalledTimes(3);
});

test('retries busy and failing requests, but not a refusal', async () => {
  let n = 0;
  const flaky = fakeOsv(() => (++n < 3 ? { status: n === 1 ? 429 : 503 } : { json: { id: 'X', modified: 'm' } }));
  expect((await createOsvClient({ fetch: flaky as unknown as typeof fetch, sleep: noWait }).getVuln('X')).id).toBe('X');
  expect(flaky).toHaveBeenCalledTimes(3);

  const missing = fakeOsv(() => ({ status: 404 }));
  await expect(createOsvClient({ fetch: missing as unknown as typeof fetch, sleep: noWait }).getVuln('X')).rejects.toThrow('OSV answered 404');
  expect(missing).toHaveBeenCalledTimes(1);

  const offline = fakeOsv(() => new TypeError('Failed to fetch'));
  await expect(createOsvClient({ fetch: offline as unknown as typeof fetch, sleep: noWait }).getVuln('X')).rejects.toThrow('Could not reach api.osv.dev');
  expect(offline).toHaveBeenCalledTimes(3);

  const wrong = fakeOsv((url) => ({ json: url.includes('querybatch') ? { results: [] } : { nothing: true } }));
  const client = createOsvClient({ fetch: wrong as unknown as typeof fetch, sleep: noWait });
  await expect(client.getVuln('X')).rejects.toThrow('unexpected record');
  await expect(client.queryBatch([{ ecosystem: 'npm', name: 'a', version: '1' }])).rejects.toThrow('unexpected answer');
});

test('encodes the id in the record URL', async () => {
  const fetchFn = fakeOsv(() => ({ json: { id: 'a/b', modified: 'm' } }));
  await createOsvClient({ fetch: fetchFn as unknown as typeof fetch, sleep: noWait }).getVuln('a/b?x');
  expect(fetchFn.mock.calls[0][0]).toBe('https://api.osv.dev/v1/vulns/a%2Fb%3Fx');
});

function memoryCache(initial: VulnRecord[] = []): VulnCache & { map: Map<string, VulnRecord> } {
  const map = new Map(initial.map((r) => [r.id, r]));
  return { map, get: async (id) => map.get(id), put: async (r) => { map.set(r.id, r); } };
}

test('reads records from the cache when they have not changed', async () => {
  const fresh = record({ id: 'FRESH', modified: '2' });
  const stale = record({ id: 'STALE', modified: '1' });
  const fetched: string[] = [];
  const client: OsvClient = {
    queryBatch: async () => [],
    getVuln: async (id) => { fetched.push(id); return record({ id, modified: '3' }); },
  };
  const cache = memoryCache([fresh, stale]);
  const progress: [number, number][] = [];
  const { records, failed } = await loadRecords(
    [{ id: 'FRESH', modified: '2' }, { id: 'STALE', modified: '3' }, { id: 'NEW', modified: '3' }, { id: 'NEW', modified: '3' }],
    client, cache, (done, total) => progress.push([done, total]),
  );
  expect([...records.keys()].sort()).toEqual(['FRESH', 'NEW', 'STALE']);
  expect(fetched.sort()).toEqual(['NEW', 'STALE']);
  expect(cache.map.get('STALE')?.modified).toBe('3');
  expect(failed).toEqual([]);
  expect(progress.at(0)).toEqual([0, 3]);
  expect(progress.at(-1)).toEqual([3, 3]);
});

test('reports records it cannot read, and fails when none can be read', async () => {
  const client: OsvClient = { queryBatch: async () => [], getVuln: async (id) => { if (id === 'BAD') throw new Error('x'); return record({ id }); } };
  const some = await loadRecords([{ id: 'OK', modified: '' }, { id: 'BAD', modified: '' }], client, null, () => {});
  expect(some.failed).toEqual(['BAD']);
  expect([...some.records.keys()]).toEqual(['OK']);
  await expect(loadRecords([{ id: 'BAD', modified: '' }], client, null, () => {})).rejects.toThrow('did not return');
  expect((await loadRecords([], client, null, () => {})).records.size).toBe(0);
});

test('stops when aborted', async () => {
  const abort = new AbortController();
  const client: OsvClient = { queryBatch: async () => [], getVuln: async (id, signal) => { abort.abort(); if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); return record({ id }); } };
  await expect(loadRecords([{ id: 'A', modified: '' }, { id: 'B', modified: '' }, { id: 'C', modified: '' }], client, null, () => {}, abort.signal)).rejects.toThrow();
});

test('scans components end to end', async () => {
  const ssl = component();
  const bash = component({ name: 'bash', version: '5.2', packages: [] });
  const py = component({ ecosystem: 'PyPI', kind: 'pypi', name: 'jinja2', version: '2.4.1', packages: [] });
  const records: Record<string, VulnRecord> = {
    'DEBIAN-CVE-2023-5678': record(),
    'PYSEC-1': record({ id: 'PYSEC-1', aliases: ['CVE-2014-1402'], summary: 'Jinja2 temp files', affected: [{ ecosystem: 'PyPI', name: 'jinja2', ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '2.7.2' }] }] }] }),
    'GHSA-aaaa-bbbb-cccc': record({ id: 'GHSA-aaaa-bbbb-cccc', aliases: ['CVE-2014-1402'], summary: 'Jinja2 insecure temp files', affected: [{ ecosystem: 'PyPI', name: 'Jinja2', ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '2.7.3' }] }] }] }),
  };
  const asked: unknown[] = [];
  const client: OsvClient = {
    queryBatch: async (queries) => { asked.push(queries); return [[{ id: 'DEBIAN-CVE-2023-5678', modified: 'm' }], [], [{ id: 'PYSEC-1', modified: 'm' }, { id: 'GHSA-aaaa-bbbb-cccc', modified: 'm' }]]; },
    getVuln: async (id) => records[id],
  };
  const phases: string[] = [];
  const result = await scanComponents([ssl, bash, py], client, null, (p) => phases.push(p.phase));
  expect(asked[0]).toEqual([
    { ecosystem: 'Debian:12', name: 'openssl', version: '3.0.11-1~deb12u1' }, { ecosystem: 'Debian:12', name: 'bash', version: '5.2' }, { ecosystem: 'PyPI', name: 'jinja2', version: '2.4.1' },
  ]);
  expect(result).toMatchObject({ checked: 3, affected: 2, unreadable: 0 });
  expect(result.findings.map((f) => [f.id, f.component.name, f.fixedIn])).toEqual([['CVE-2023-5678', 'openssl', '3.0.11-1~deb12u2'], ['CVE-2014-1402', 'jinja2', '2.7.2']]);
  expect(phases[0]).toBe('matching');
  expect(phases).toContain('details');
});

test('builds links only from safe values', () => {
  expect(cveLink('CVE-2023-5678')).toBe('https://www.cve.org/CVERecord?id=CVE-2023-5678');
  expect(nvdLink('CVE-2023-5678')).toBe('https://nvd.nist.gov/vuln/detail/CVE-2023-5678');
  expect(cveLink('CVE-2023-5678/../../x')).toBeNull();
  expect(cveLink('CVE-23-1')).toBeNull();
  expect(osvLink('GHSA-a/b')).toBe('https://osv.dev/vulnerability/GHSA-a%2Fb');
  expect(externalUrl('https://www.debian.org/security/2023/dsa-5551')).toBe('https://www.debian.org/security/2023/dsa-5551');
  expect(externalUrl('http://example.com/a')).toBe('http://example.com/a');
  for (const bad of ['javascript:alert(1)', 'data:text/html,<script>', 'ftp://example.com', '//example.com', 'not a url', 'https://user:pass@example.com/', 'JAVASCRIPT:alert(1)']) {
    expect(externalUrl(bad), bad).toBeNull();
  }
});

test('chooses the record and remediation links', () => {
  const base = { id: 'CVE-2023-5678', cve: 'CVE-2023-5678', ids: ['CVE-2023-5678'], advisory: null, fix: null };
  const on = (ecosystem: string, over = {}) => ({ ...base, component: { ecosystem }, ...over });
  expect(recordLink(on('Debian:12'))).toBe('https://www.cve.org/CVERecord?id=CVE-2023-5678');
  expect(remediationLink(on('Debian:12'))).toBe('https://security-tracker.debian.org/tracker/CVE-2023-5678');
  expect(remediationLink(on('Ubuntu:22.04:LTS'))).toBe('https://ubuntu.com/security/CVE-2023-5678');
  expect(remediationLink(on('Alpine:v3.19'))).toBe('https://security.alpinelinux.org/vuln/CVE-2023-5678');
  // Language packages: the GitHub advisory, then the advisory and the fix the record names.
  const ghsa = ['CVE-2023-5678', 'GHSA-c2fh-m6xr-w3jq'];
  expect(remediationLink(on('npm', { ids: ghsa }))).toBe('https://github.com/advisories/GHSA-c2fh-m6xr-w3jq');
  expect(remediationLink(on('npm', { advisory: 'https://example.com/advisory', fix: 'https://example.com/fix' }))).toBe('https://example.com/advisory');
  expect(remediationLink(on('npm', { advisory: 'javascript:alert(1)', fix: 'https://example.com/fix' }))).toBe('https://example.com/fix');
  expect(remediationLink(on('npm', { advisory: 'javascript:alert(1)', fix: 'data:x' }))).toBe('https://osv.dev/vulnerability/CVE-2023-5678');
  // No CVE: the GitHub advisory is the record.
  expect(recordLink(on('npm', { id: 'GHSA-c2fh-m6xr-w3jq', cve: null, ids: ['GHSA-c2fh-m6xr-w3jq'] }))).toBe('https://github.com/advisories/GHSA-c2fh-m6xr-w3jq');
  expect(recordLink(on('npm', { id: 'MAL-2023-1', cve: null, ids: ['MAL-2023-1'] }))).toBe('https://osv.dev/vulnerability/MAL-2023-1');
});
