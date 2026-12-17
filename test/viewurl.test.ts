import { expect, test } from 'vitest';
import { compareQuery, imageLink, imageQuery, readableQuery } from '../src/links';
import { COMPARE_TAB_IDS, TAB_IDS, readCompareView, readView, writeCompareView, writeView } from '../src/lib/viewurl';
import type { ViewState } from '../src/lib/viewurl';

// Build steps 1 and 2 have no layer: the layers are made by steps 3, 4, 6 and 7.
const steps = [{ number: 3 }, { number: 4 }, { number: 6 }, { number: 7 }];
const defaults: ViewState = {
  tab: 'layers',
  files: { layer: null, path: '', file: null },
  compare: { from: 2, to: 3, open: null },
  history: { path: null },
};
const view = (patch: Partial<ViewState>): ViewState => ({ ...defaults, ...patch });
const params = (query: string) => new URLSearchParams(query);

test('leaves the address as it is on the first tab', () => {
  expect(writeView(params('ref=nginx:1.25&platform=linux/arm64'), defaults, steps).toString()).toBe(params('ref=nginx:1.25&platform=linux/arm64').toString());
});

test('writes the tab, and the state of that tab alone', () => {
  const state = view({ tab: 'files', files: { layer: null, path: 'etc/nginx', file: 'etc/nginx/nginx.conf' }, compare: { from: 0, to: 1, open: 'x' }, history: { path: 'y' } });
  expect(writeView(params('ref=nginx'), state, steps).toString()).toBe(params('ref=nginx&tab=files&dir=etc/nginx&file=etc/nginx/nginx.conf').toString());
  // The layers of a layer view are named by their build step, and a folder or file means the merged filesystem.
  expect(writeView(params('ref=nginx'), view({ tab: 'files', files: { layer: 2, path: 'etc', file: 'etc/x' } }), steps).toString()).toBe('ref=nginx&tab=files&layer=6');
  expect(writeView(params('ref=nginx'), view({ tab: 'compare', compare: { from: 0, to: 3, open: 'etc/passwd' } }), steps).toString()).toBe('ref=nginx&tab=compare&from=3&to=7&diff=etc%2Fpasswd');
  expect(writeView(params('ref=nginx'), view({ tab: 'history', history: { path: 'usr/bin/env' } }), steps).toString()).toBe('ref=nginx&tab=history&path=usr%2Fbin%2Fenv');
  expect(writeView(params('ref=nginx'), view({ tab: 'packages' }), steps).toString()).toBe('ref=nginx&tab=packages');
});

test('replaces what an earlier view wrote and keeps the other parameters', () => {
  const next = writeView(params('ref=a&platform=linux/amd64&tab=files&dir=etc&file=etc/x&layer=3&diff=z'), view({ tab: 'environment' }), steps);
  expect(next.toString()).toBe('ref=a&platform=linux%2Famd64&tab=environment');
});

test('reads back what it wrote, for every tab', () => {
  const states: ViewState[] = [
    defaults,
    view({ tab: 'files', files: { layer: null, path: 'usr/lib', file: 'usr/lib/os-release' } }),
    view({ tab: 'files', files: { layer: 3, path: '', file: null } }),
    view({ tab: 'compare', compare: { from: 1, to: 3, open: 'etc/hosts' } }),
    view({ tab: 'history', history: { path: 'var/lib/dpkg/status' } }),
    ...TAB_IDS.map((tab) => view({ tab })),
  ];
  for (const state of states) {
    const written = writeView(params('ref=nginx'), state, steps);
    const read = readView(new URLSearchParams(written.toString()), steps, defaults);
    // A tab's own state comes back; the others are what the address does not say.
    expect(read.tab).toBe(state.tab);
    if (state.tab === 'files') expect(read.files).toEqual(state.files.layer === null ? state.files : { ...state.files, path: '', file: null });
    if (state.tab === 'compare') expect(read.compare).toEqual(state.compare);
    if (state.tab === 'history') expect(read.history).toEqual(state.history);
  }
});

test('ignores a tab, layer or step the image does not have', () => {
  const read = readView(params('tab=nonsense&layer=99&from=abc&to=-1&dir=&file=//&diff=&path='), steps, defaults);
  expect(read).toEqual({ ...defaults, files: { layer: null, path: '', file: null }, history: { path: null } });
  // A step without a layer (1 and 2 here) is not a layer either.
  expect(readView(params('tab=files&layer=1'), steps, defaults).files.layer).toBeNull();
  expect(readView(params('tab=compare&from=4&to=7'), steps, defaults).compare).toEqual({ from: 1, to: 3, open: null });
  // Only a plain number names a step.
  for (const bad of ['3.5', '0x3', '3 ', '３', '1e1', ' 3']) expect(readView(params(`layer=${encodeURIComponent(bad)}`), steps, defaults).files.layer, bad).toBeNull();
});

test('a leading slash on a path does not matter, and a path is only text', () => {
  expect(readView(params('tab=files&file=/etc/passwd'), steps, defaults).files.file).toBe('etc/passwd');
  const hostile = '<img src=x onerror=alert(1)>/../../javascript:alert(1)';
  expect(readView(params(`tab=history&path=${encodeURIComponent(hostile)}`), steps, defaults).history.path).toBe(hostile);
});

test('puts a path in the query as a value that cannot end itself', () => {
  const next = writeView(params('ref=nginx'), view({ tab: 'files', files: { layer: null, path: 'a&b=c#d?e', file: 'x y/%41' } }), steps);
  const query = readableQuery(next);
  // Slashes stay readable; every character that could end a value or start another is encoded.
  expect(query).toBe('ref=nginx&tab=files&dir=a%26b%3Dc%23d%3Fe&file=x+y/%2541');
  const back = new URLSearchParams(query);
  expect([...back.keys()]).toEqual(['ref', 'tab', 'dir', 'file']);
  expect(back.get('dir')).toBe('a&b=c#d?e');
  expect(back.get('file')).toBe('x y/%41');
  expect(imageQuery(next)).toBe(`/image?${query}`);
  expect(compareQuery(params('from=a:1&to=b:2&file=/x'))).toBe('/compare?from=a:1&to=b:2&file=/x');
  expect(imageLink('ghcr.io/o/r:1', { tab: 'files' })).toBe('/image?ref=ghcr.io/o/r:1&tab=files');
});

test('reads the tab of the tag comparison, and a file that names no tab opens Files', () => {
  expect(readCompareView(params('from=a:1&to=a:2'))).toEqual({ tab: 'overview', file: null });
  expect(readCompareView(params('tab=vulnerabilities'))).toEqual({ tab: 'vulnerabilities', file: null });
  expect(readCompareView(params('tab=files&file=/etc/app.conf'))).toEqual({ tab: 'files', file: 'etc/app.conf' });
  expect(readCompareView(params('file=etc/app.conf'))).toEqual({ tab: 'files', file: 'etc/app.conf' });
  // A tab that is not one of ours is the overview, and a file belongs to the Files tab alone.
  expect(readCompareView(params('tab=nope'))).toEqual({ tab: 'overview', file: null });
  expect(readCompareView(params('tab=secrets&file=etc/x'))).toEqual({ tab: 'secrets', file: null });
  // The tabs of the image page are not tabs of the comparison.
  expect(COMPARE_TAB_IDS.filter((id) => !(TAB_IDS as readonly string[]).includes(id))).toEqual(['overview']);
});

test('writes the tab of the tag comparison and leaves the rest of the address alone', () => {
  const base = 'from=nginx:1.25&to=nginx:1.26&platform=linux/arm64';
  expect(writeCompareView(params(base), { tab: 'overview', file: null }).toString()).toBe(params(base).toString());
  expect(writeCompareView(params(base), { tab: 'secrets', file: 'etc/x' }).toString()).toBe(`${params(base).toString()}&tab=secrets`);
  expect(writeCompareView(params(`${base}&tab=files&file=a`), { tab: 'files', file: 'etc/app.conf' }).toString()).toBe(`${params(base).toString()}&tab=files&file=etc%2Fapp.conf`);
  const round = writeCompareView(params(base), { tab: 'files', file: 'usr/bin/x' });
  expect(readCompareView(round)).toEqual({ tab: 'files', file: 'usr/bin/x' });
});
