import { beforeEach, expect, test, vi } from 'vitest';
import { buildFindings } from '../src/lib/findings';
import type { Component } from '../src/lib/inventory';
import { createOsvClient, parseVuln } from '../src/lib/osv';
import type { VulnRecord } from '../src/lib/osv';
import { scanComponents } from '../src/lib/scan';
import {
  compareTomcat, createTomcatList, forgetTomcatList, loadTomcatList, parseAffects, parseTomcatList, semverOf, TomcatListError, tomcatRecords,
} from '../src/lib/tomcatsec';
import { remediationLink } from '../src/links';

// The Apache Tomcat project's list of vulnerabilities (the source of its security page),
// cut down to what the real 10.x file has: a long heading, an entity, an "Affects" line
// followed by a note, a CVE named in a paragraph, a section with two releases, and the
// part at the end that is not about Tomcat. The 2026 entries are the real ones.
const LIST = `<?xml version="1.0" encoding="UTF-8"?>
<document>
<body>
  <section name="Apache Tomcat 10.x vulnerabilities">
    <p>This page lists all security vulnerabilities fixed in released versions.
       Users should also be aware of <cve>CVE-2019-2684</cve>, a JRE vulnerability.</p>
  </section>

  <section name="Table of Contents">
    <toc/>
  </section>

  <section name="Fixed in Apache Tomcat 10.1.63" rtext="2026-12-09">

    <p><strong>Low: HTTP request smuggling due to processing of bare LF</strong>
       <cve>CVE-2026-136767</cve></p>

    <p>Inconsistent interpretation of HTTP requests vulnerability due to
       processing a bare LF.</p>

    <p>This was fixed with commits
       <hashlink hash="44b9a18c492da656f720af52a579f329508fba83"/>.</p>

    <p>Affects: 10.1.24 to 10.1.62</p>

    <p><strong>Important: AJP request
       smuggling</strong>
       <cve>CVE-2026-135329</cve></p>

    <p>Affects: 10.1.0-M1 to 10.1.62</p>

    <p><strong>Low: Only the newest releases</strong>
       <cve>CVE-2026-138046</cve></p>

    <p>Affects: 10.1.62</p>
  </section>

  <section name="Fixed in Apache Tomcat 10.1.62" rtext="2026-11-16">

    <p><strong>Important: RewriteValve [F]/[G]/[R] rule matches do not stop processing</strong>
       <cve>CVE-2026-118028</cve></p>

    <p>Affects: 10.1.0-M1 to 10.1.61</p>

    <p><strong>Low: Jasper JSTL &lt;c:redirect&gt; plug-in implementation omits
       page abort</strong>
       <cve>CVE-2026-74049</cve></p>

    <p>Affects: 10.1.24 to 10.1.57<br/>
       Users who followed the security guidance to remove the examples web
       application are not affected.</p>
  </section>

  <section name="Fixed in Apache Tomcat 10.0.0-M10" rtext="17 November 2020">

    <p><strong>Moderate: An old one</strong>
       <cve>CVE-2020-9999</cve></p>

    <p>Affects: 10.0.0-M1 to 10.0.0-M9</p>
  </section>

  <section name="Fixed in Apache Tomcat 8.5.5 and 8.0.37" rtext="2016">

    <p><strong>Important: Two lines at once</strong>
       <cve>CVE-2016-5388</cve> (a.k.a. "Httpoxy")</p>

    <p>Affects: 8.5.0 to 8.5.4, 8.0.0.RC1 to 8.0.36</p>
  </section>

  <section name="Fixed in Apache Tomcat 10.1.99" rtext="2027">

    <p><strong>Important: About something else</strong>
       <cve>CVE-2014-0160</cve></p>

    <p>Affects: OpenSSL 1.0.1-1.0.1f, tcnative 1.1.24-1.1.29</p>

    <p><strong>Low: Without a line of affected releases</strong>
       <cve>CVE-2018-8014</cve></p>

    <p>Nothing here.</p>
  </section>

  <section name="Not a vulnerability in Tomcat">

    <p><strong>Critical: Remote Code Execution via log4j</strong>
       <cve>CVE-2021-44228</cve></p>

    <p>Affects: 10.0.0-M1 to 10.0.0-M4</p>
  </section>
</body>
</document>
`;

const tomcat = (version: string): Component => ({ ecosystem: 'Bitnami', kind: 'maven', name: 'tomcat', version, packages: ['org.apache.tomcat:tomcat'], layer: 0 } as Component);

beforeEach(() => forgetTomcatList());

test('versions compare as Tomcat numbers them: milestones and candidates before the release, numbers as numbers', () => {
  const order = ['10.0.0-M1', '10.0.0-M9', '10.0.0-M10', '10.0.0-RC1', '10.0.0', '10.1.9', '10.1.10', '10.1.62', '11.0.0-M20', '11.0.0'];
  for (let i = 0; i + 1 < order.length; i++) {
    expect(compareTomcat(order[i], order[i + 1]), `${order[i]} before ${order[i + 1]}`).toBeLessThan(0);
    expect(compareTomcat(order[i + 1], order[i])).toBeGreaterThan(0);
  }
  expect(compareTomcat('9.0.0.M1', '9.0.0-M1')).toBe(0);
  expect(compareTomcat('10.1.60', '10.1.60')).toBe(0);
  expect(compareTomcat('10.1.60', 'banana')).toBeNull();
  expect(compareTomcat('10.1.60.redhat-1', '10.1.60')).toBeNull();
  expect(semverOf('9.0.0.M5')).toBe('9.0.0-M5');
  expect(semverOf('10.1.63')).toBe('10.1.63');
  expect(semverOf('8.0.0.RC10')).toBe('8.0.0-RC10');
});

test('the Affects line: a range, one release, hyphen ranges, several of them; anything else is not Tomcat', () => {
  expect(parseAffects('10.1.24 to 10.1.62')).toEqual([{ from: '10.1.24', to: '10.1.62' }]);
  expect(parseAffects('10.1.62')).toEqual([{ from: '10.1.62', to: '10.1.62' }]);
  expect(parseAffects('7.0.0-7.0.99')).toEqual([{ from: '7.0.0', to: '7.0.99' }]);
  expect(parseAffects('10.1.0-M1 to 10.1.62')).toEqual([{ from: '10.1.0-M1', to: '10.1.62' }]);
  expect(parseAffects('8.5.0 to 8.5.4, 8.0.0.RC1 to 8.0.36')).toEqual([{ from: '8.5.0', to: '8.5.4' }, { from: '8.0.0.RC1', to: '8.0.36' }]);
  expect(parseAffects('9.0.0.M1 to 9.0.35?')).toEqual([{ from: '9.0.0.M1', to: '9.0.35' }]);
  expect(parseAffects('OpenSSL 1.0.1-1.0.1f, tcnative 1.1.24-1.1.29')).toEqual([]);
  expect(parseAffects('Debian, Ubuntu and potentially other downstream distributions.')).toEqual([]);
  // One part it cannot read and the whole line is left out: half a line is a guess.
  expect(parseAffects('8.5.0 to 8.5.4, something')).toEqual([]);
  expect(parseAffects('')).toEqual([]);
  expect(parseAffects('10.1.0 to 10.1.5 and then some')).toEqual([]);
});

test('the list becomes one issue per CVE with its heading, rating, fixed release and affected releases', () => {
  const issues = parseTomcatList(LIST);
  expect(issues.map((i) => i.cve)).toEqual(['CVE-2026-136767', 'CVE-2026-135329', 'CVE-2026-138046', 'CVE-2026-118028', 'CVE-2026-74049', 'CVE-2020-9999', 'CVE-2016-5388']);
  expect(issues[0]).toEqual({
    cve: 'CVE-2026-136767', title: 'HTTP request smuggling due to processing of bare LF', impact: 'low',
    fixed: ['10.1.63'], affects: [{ from: '10.1.24', to: '10.1.62' }],
  });
  // A title that runs over two lines, the team's "Important" read as high.
  expect(issues[1]).toMatchObject({ title: 'AJP request smuggling', impact: 'high' });
  // An entity is text again, and a note after the line of releases does not matter.
  expect(issues[4]).toMatchObject({ title: 'Jasper JSTL <c:redirect> plug-in implementation omits page abort', affects: [{ from: '10.1.24', to: '10.1.57' }] });
  // Text after the CVE tag, and a section for two releases.
  expect(issues[6]).toMatchObject({ fixed: ['8.5.5', '8.0.37'], impact: 'high', affects: [{ from: '8.5.0', to: '8.5.4' }, { from: '8.0.0.RC1', to: '8.0.36' }] });
  // Not listed: a CVE named in a paragraph, the section about something else, an entry
  // with no affected releases, and the part that is not a vulnerability in Tomcat.
  for (const gone of ['CVE-2019-2684', 'CVE-2014-0160', 'CVE-2018-8014', 'CVE-2021-44228']) expect(issues.map((i) => i.cve)).not.toContain(gone);
});

test('the issues of an installed release: ends included, and the rest left out', () => {
  const issues = parseTomcatList(LIST);
  const at = (version: string) => tomcatRecords(issues, version).map((r) => r.id);
  expect(at('10.1.60')).toEqual(['CVE-2026-136767', 'CVE-2026-135329', 'CVE-2026-118028']);
  // The last release of a range is affected, the next one is not; the first one too.
  expect(at('10.1.62')).toEqual(['CVE-2026-136767', 'CVE-2026-135329', 'CVE-2026-138046']);
  expect(at('10.1.63')).toEqual([]);
  expect(at('10.1.24')).toContain('CVE-2026-74049');
  expect(at('10.1.23')).not.toContain('CVE-2026-74049');
  expect(at('10.1.57')).toContain('CVE-2026-74049');
  expect(at('10.1.58')).not.toContain('CVE-2026-74049');
  // A milestone sits before the release: 10.0.0-M5 is in 10.0.0-M1 to 10.0.0-M9, 10.0.0 is not.
  expect(at('10.0.0-M5')).toEqual(['CVE-2020-9999']);
  expect(at('10.0.0')).toEqual([]);
  // A release the page does not have a line for gives nothing, never an error.
  expect(at('12.0.1')).toEqual([]);
  expect(tomcatRecords(issues, 'not-a-version')).toEqual([]);
});

test('a record is the CVE itself, in OSV\'s shape, with the Tomcat team\'s rating and a link to the project\'s page', () => {
  const [record] = tomcatRecords(parseTomcatList(LIST), '10.1.60');
  expect(record).toEqual({
    id: 'CVE-2026-136767', modified: '', aliases: [], withdrawn: false,
    summary: 'Apache Tomcat: HTTP request smuggling due to processing of bare LF', details: '',
    references: [{ type: 'ADVISORY', url: 'https://tomcat.apache.org/security-10.html#Fixed_in_Apache_Tomcat_10.1.63' }],
    affected: [{ ecosystem: 'Bitnami', name: 'tomcat', ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '10.1.63' }] }] }],
    rating: { level: 'low', score: null, source: 'Apache Tomcat security team' },
  });
  // A section for two releases: the fix is the one of the same series, with no anchor.
  const old = tomcatRecords(parseTomcatList(LIST), '8.5.2')[0];
  expect(old.affected[0].ranges[0].events).toEqual([{ introduced: '0' }, { fixed: '8.5.5' }]);
  expect(old.references[0].url).toBe('https://tomcat.apache.org/security-8.html');
  const older = tomcatRecords(parseTomcatList(LIST), '8.0.0.RC3')[0];
  expect(older.affected[0].ranges[0].events).toEqual([{ introduced: '0' }, { fixed: '8.0.37' }]);
});

test('a finding from the list: the CVE, the fix, the rating, the page of the project to fix it', () => {
  const found = buildFindings(tomcat('10.1.60'), tomcatRecords(parseTomcatList(LIST), '10.1.60'));
  const bare = found.find((f) => f.id === 'CVE-2026-136767')!;
  expect(bare).toMatchObject({
    cve: 'CVE-2026-136767', fixedIn: '10.1.63', rating: { level: 'low', source: 'Apache Tomcat security team' },
    title: 'Apache Tomcat: HTTP request smuggling due to processing of bare LF',
  });
  expect(remediationLink(bare)).toBe('https://tomcat.apache.org/security-10.html#Fixed_in_Apache_Tomcat_10.1.63');
});

// The Bitnami record OSV has for CVE-2026-118028, which the list knows as well.
const OSV_RECORD = {
  id: 'BIT-tomcat-2026-118028', modified: '2026-11-27T09:45:04Z', aliases: ['CVE-2026-118028'],
  summary: 'Apache Tomcat: RewriteValve [F]/[G]/[R] rule matches do not stop processing', details: 'long text',
  affected: [{ package: { name: 'tomcat', ecosystem: 'Bitnami' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '10.1.20' }, { fixed: '10.1.62' }] }] }],
  database_specific: { severity: 'Critical' },
};

test('a CVE that OSV and the list both know is one finding: the worst rating, the nearest fix', () => {
  const records = [parseVuln(OSV_RECORD)!, ...tomcatRecords(parseTomcatList(LIST), '10.1.60')];
  const found = buildFindings(tomcat('10.1.60'), records);
  expect(found.filter((f) => f.cve === 'CVE-2026-118028')).toHaveLength(1);
  const both = found.find((f) => f.cve === 'CVE-2026-118028')!;
  expect(both.rating).toMatchObject({ level: 'critical' });
  expect(both.fixedIn).toBe('10.1.62');
  expect(both.ids).toEqual(expect.arrayContaining(['CVE-2026-118028', 'BIT-tomcat-2026-118028']));
  // The ones only the list has are there too.
  expect(found.map((f) => f.id).sort()).toEqual(['CVE-2026-118028', 'CVE-2026-135329', 'CVE-2026-136767']);
});

test('text from the list is only text: markup, long titles, odd ids and odd versions', () => {
  const hostile = `<section name="Fixed in Apache Tomcat 10.1.70" rtext="x">
    <p><strong>Critical: &lt;img src=x onerror=alert(1)&gt;&#x3C;script&#x3E;${'long '.repeat(80)}</strong>
       <cve>CVE-2026-100001</cve></p>
    <p>Affects: 10.1.0 to 10.1.99</p>
    <p><strong>Low: not an id</strong> <cve>CVE-2026-1; drop table</cve></p>
    <p>Affects: 10.1.0 to 10.1.99</p>
    <p><strong>Low: bad versions</strong> <cve>CVE-2026-100002</cve></p>
    <p>Affects: 10.1.0 to 10.1.99'"><script></p>
    <p><strong>Low: nested <code>markup</code> in a heading</strong> <cve>CVE-2026-100003</cve></p>
    <p>Affects: 10.1.0 to 10.1.99</p>
  </section>
  <section name="Fixed in Apache Tomcat 10.1.71&quot;&gt;&lt;script&gt;" rtext="x">
    <p><strong>Low: bad section</strong> <cve>CVE-2026-100004</cve></p>
    <p>Affects: 10.1.0 to 10.1.99</p>
  </section>`;
  const issues = parseTomcatList(hostile);
  expect(issues.map((i) => i.cve)).toEqual(['CVE-2026-100001', 'CVE-2026-100003']);
  expect(issues[0].impact).toBe('critical');
  expect(issues[0].title.length).toBeLessThanOrEqual(160);
  // The tags written as entities come out as characters of a string: React draws them as text.
  expect(issues[0].title).toContain('<img src=x onerror=alert(1)>');
  expect(issues[1].title).toBe('nested markup in a heading');
  // The link is built from digits and a release that passed the version pattern.
  for (const record of tomcatRecords(issues, '10.1.60')) expect(record.references[0].url).toMatch(/^https:\/\/tomcat\.apache\.org\/security-10\.html#Fixed_in_Apache_Tomcat_10\.1\.70$/);
});

test('a page of the list is read with a plain request that says nothing about the image', async () => {
  const fetchFn = vi.fn(async () => new Response(LIST));
  const issues = await loadTomcatList(10, undefined, { fetch: fetchFn as unknown as typeof fetch });
  expect(issues).toHaveLength(7);
  expect(fetchFn).toHaveBeenCalledTimes(1);
  const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
  // Only the branch is in it: no version, no package, no image.
  expect(url).toBe('https://raw.githubusercontent.com/apache/tomcat-site/master/xdocs/security-10.xml');
  expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  expect(init.method).toBeUndefined();
  expect(init.body).toBeUndefined();
});

test('a page is kept for a few minutes, and a failure is not kept', async () => {
  let now = 1_000_000;
  const options = { now: () => now };
  const fetchFn = vi.fn(async () => new Response(LIST));
  const load = () => loadTomcatList(10, undefined, { ...options, fetch: fetchFn as unknown as typeof fetch });
  await load();
  await load();
  now += 5 * 60_000;
  await load();
  expect(fetchFn).toHaveBeenCalledTimes(1);
  now += 6 * 60_000;
  await load();
  expect(fetchFn).toHaveBeenCalledTimes(2);

  forgetTomcatList();
  const failing = vi.fn(async () => new Response('no', { status: 503 }));
  await expect(loadTomcatList(9, undefined, { fetch: failing as unknown as typeof fetch })).rejects.toThrow(TomcatListError);
  await expect(loadTomcatList(9, undefined, { fetch: failing as unknown as typeof fetch })).rejects.toThrow(/503/);
  expect(failing).toHaveBeenCalledTimes(2);
});

test('a branch with no page, a network failure and an oversized answer are errors of the list, not of the scan', async () => {
  await expect(loadTomcatList(12, undefined, { fetch: (async () => new Response('404: Not Found', { status: 404 })) as unknown as typeof fetch })).rejects.toThrow(/404/);
  await expect(loadTomcatList(10, undefined, { fetch: (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch })).rejects.toThrow('Could not reach the Tomcat project\'s list');
  await expect(loadTomcatList(11, undefined, { fetch: (async () => new Response('x'.repeat(2_000_001))) as unknown as typeof fetch })).rejects.toThrow(/larger than expected/);
});

test('a request that hangs gives up, and leaving the page stops it', async () => {
  vi.useFakeTimers();
  try {
    const hang = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))) as unknown as typeof fetch;
    const slow = loadTomcatList(10, undefined, { fetch: hang });
    const caught = expect(slow).rejects.toThrow('Could not reach the Tomcat project\'s list');
    await vi.advanceTimersByTimeAsync(15_001);
    await caught;

    const user = new AbortController();
    const left = loadTomcatList(9, user.signal, { fetch: hang });
    const stopped = expect(left).rejects.toMatchObject({ name: 'AbortError' });
    user.abort();
    await stopped;
  } finally { vi.useRealTimers(); }
});

test('the supplement answers only for Tomcat, by the branch of the installed release', async () => {
  const fetchFn = vi.fn(async (_url: string) => new Response(LIST));
  const list = createTomcatList({ fetch: fetchFn as unknown as typeof fetch });
  expect(list.appliesTo(tomcat('10.1.60'))).toBe(true);
  expect(list.appliesTo({ ...tomcat('1.0'), ecosystem: 'Maven', name: 'tomcat' })).toBe(false);
  expect(list.appliesTo({ ...tomcat('1.0'), name: 'nginx' })).toBe(false);
  expect((await list.records(tomcat('10.1.60'))).map((r) => r.id)).toEqual(['CVE-2026-136767', 'CVE-2026-135329', 'CVE-2026-118028']);
  expect(String(fetchFn.mock.calls[0]?.[0])).toMatch(/security-10\.xml$/);
  expect(await list.records(tomcat('x.y.z'))).toEqual([]);
});

// A fake OSV that knows one record for Tomcat 10.1.60 and nothing else.
function osv(record = OSV_RECORD) {
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith('/v1/querybatch')) {
      const body = JSON.parse(String(init?.body)) as { queries: unknown[] };
      return new Response(JSON.stringify({ results: body.queries.map(() => ({ vulns: [{ id: record.id, modified: record.modified }] })) }));
    }
    return new Response(JSON.stringify(record));
  });
  return createOsvClient({ fetch: fetchFn as unknown as typeof fetch, sleep: async () => {} });
}

test('the scan adds what the list knows and OSV does not: the CVE of the report shows with its fix', async () => {
  const list = createTomcatList({ fetch: (async () => new Response(LIST)) as unknown as typeof fetch });
  const result = await scanComponents([tomcat('10.1.60')], osv(), null, () => {}, undefined, [list]);
  expect(result.unavailable).toEqual([]);
  expect(result.checked).toBe(1);
  expect(result.affected).toBe(1);
  expect(result.findings.map((f) => f.id)).toEqual(['CVE-2026-118028', 'CVE-2026-135329', 'CVE-2026-136767']);
  expect(result.findings.find((f) => f.id === 'CVE-2026-136767')).toMatchObject({ fixedIn: '10.1.63', rating: { level: 'low' } });
  // The one OSV has keeps OSV's higher rating.
  expect(result.findings.find((f) => f.id === 'CVE-2026-118028')?.rating?.level).toBe('critical');
});

test('with no supplement the scan is what it was', async () => {
  const result = await scanComponents([tomcat('10.1.60')], osv(), null, () => {});
  expect(result.findings.map((f) => f.id)).toEqual(['CVE-2026-118028']);
  expect(result.unavailable).toEqual([]);
});

test('when the list cannot be read the scan still answers from OSV and says what is missing', async () => {
  const list = createTomcatList({ fetch: (async () => new Response('down', { status: 502 })) as unknown as typeof fetch });
  const result = await scanComponents([tomcat('10.1.60')], osv(), null, () => {}, undefined, [list]);
  expect(result.findings.map((f) => f.id)).toEqual(['CVE-2026-118028']);
  expect(result.unavailable).toEqual(['the Apache Tomcat project\'s list of vulnerabilities']);
});

test('a component the list does not cover is not sent to it', async () => {
  const fetchFn = vi.fn(async () => new Response(LIST));
  const list = createTomcatList({ fetch: fetchFn as unknown as typeof fetch });
  const other = { ...tomcat('1.2.3'), ecosystem: 'Debian:12', kind: 'deb', name: 'curl' } as Component;
  await scanComponents([other], osv({ ...OSV_RECORD, id: 'DSA-1', aliases: [] } as typeof OSV_RECORD), null, () => {}, undefined, [list]);
  expect(fetchFn).not.toHaveBeenCalled();
});

test('leaving the page while the list is read ends the scan quietly', async () => {
  const abort = new AbortController();
  const hang = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))) as unknown as typeof fetch;
  const list = createTomcatList({ fetch: hang });
  const scan = scanComponents([tomcat('10.1.60')], osv(), null, () => {}, abort.signal, [list]);
  const ended = expect(scan).rejects.toMatchObject({ name: 'AbortError' });
  setTimeout(() => abort.abort(), 20);
  await ended;
});

// Guard the shape of the records the list makes: the same fields OSV's records have, so
// nothing downstream needs to know where a record came from.
test('a record from the list has exactly the fields of an OSV record', () => {
  const [made] = tomcatRecords(parseTomcatList(LIST), '10.1.60');
  const parsed = parseVuln(OSV_RECORD) as VulnRecord;
  expect(Object.keys(made).sort()).toEqual(Object.keys(parsed).sort());
});
