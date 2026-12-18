import { describe, expect, it } from 'vitest';
import type { Finding as Vuln } from '../src/lib/findings';
import type { Step } from '../src/lib/image';
import { changedSteps, diffLayers } from '../src/lib/layerdiff';
import type { Finding as Secret } from '../src/lib/secrets';
import { countSecrets, diffSecrets } from '../src/lib/secretdiff';
import { countChanges, diffFindings } from '../src/lib/vulndiff';

let number = 0;
// A step of the history. A step with a digest wrote that layer.
function step(op: string, args: string, digest?: string, size = 1000): Step {
  number++;
  return { op, args, number, layer: digest ? { digest, size, mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip', index: number } : null };
}
const view = (pairs: ReturnType<typeof diffLayers>['pairs']) => pairs.map((p) => `${p.status}:${(p.before ?? p.after)?.op} ${(p.before ?? p.after)?.args}${p.status === 'changed' ? ` > ${p.after?.args}` : ''}`);

describe('layers of two tags', () => {
  const base = [step('ADD', 'rootfs', 'sha256:base'), step('ENV', 'A=1'), step('RUN', 'apt-get install a', 'sha256:a1'), step('CMD', '["run"]')];

  it('finds every step the same in two identical histories', () => {
    const diff = diffLayers(base, base.map((s) => ({ ...s })));
    expect(diff.counts).toEqual({ same: 4, rebuilt: 0, changed: 0, removed: 0, added: 0 });
    expect(changedSteps(diff)).toBe(0);
    expect(diff.sharedLayers).toBe(2);
    expect(diff.size).toEqual([2000, 2000]);
  });

  it('says a step is rebuilt when the text is the same and the layer is not', () => {
    const next = [step('ADD', 'rootfs', 'sha256:base2'), step('ENV', 'A=1'), step('RUN', 'apt-get install a', 'sha256:a2'), step('CMD', '["run"]')];
    const diff = diffLayers(base, next);
    expect(view(diff.pairs)).toEqual(['rebuilt:ADD rootfs', 'same:ENV A=1', 'rebuilt:RUN apt-get install a', 'same:CMD ["run"]']);
    expect(diff.sharedLayers).toBe(0);
  });

  it('pairs a step that changed with the one of its kind in the same gap', () => {
    const next = [base[0], step('ENV', 'A=2'), base[2], base[3]];
    expect(view(diffLayers(base, next).pairs)).toEqual(['same:ADD rootfs', 'changed:ENV A=1 > A=2', 'same:RUN apt-get install a', 'same:CMD ["run"]']);
  });

  it('lists a new step where it appears and a removed one where it was', () => {
    const next = [base[0], base[1], base[2], step('RUN', 'curl -O x', 'sha256:x'), base[3]];
    const diff = diffLayers(base, next);
    expect(view(diff.pairs)).toEqual(['same:ADD rootfs', 'same:ENV A=1', 'same:RUN apt-get install a', 'added:RUN curl -O x', 'same:CMD ["run"]']);
    expect(diff.counts.added).toBe(1);
    expect(view(diffLayers(next, base).pairs)).toContain('removed:RUN curl -O x');
  });

  it('keeps added steps before a changed one in the order of the new history', () => {
    const before = [step('ADD', 'rootfs', 'sha256:base'), step('RUN', 'old', 'sha256:old')];
    const after = [step('ADD', 'rootfs', 'sha256:base'), step('ENV', 'NEW=1'), step('RUN', 'new', 'sha256:new')];
    expect(view(diffLayers(before, after).pairs)).toEqual(['same:ADD rootfs', 'added:ENV NEW=1', 'changed:RUN old > new']);
  });

  it('counts every step of two histories that share nothing as removed and added or changed', () => {
    const diff = diffLayers([step('RUN', 'a', 'sha256:1')], [step('COPY', 'b', 'sha256:2')]);
    expect(diff.counts).toMatchObject({ removed: 1, added: 1, same: 0 });
    expect(diff.pairs.length).toBe(2);
  });

  it('handles empty histories', () => {
    expect(diffLayers([], []).pairs).toEqual([]);
    expect(diffLayers([], base).counts.added).toBe(4);
    expect(diffLayers(base, []).counts.removed).toBe(4);
  });
});

const component = (name: string, version = '1.0', ecosystem = 'Maven') => ({ ecosystem, kind: 'maven' as const, name, version, packages: [], layer: 0 });
const vuln = (id: string, name: string, version = '1.0'): Vuln => ({ id, cve: id, ids: [id], title: id, component: component(name, version), fixedIn: null, rating: null, advisory: null, fix: null });

describe('vulnerabilities of two tags', () => {
  it('splits what is new, fixed and unchanged, in that order', () => {
    const before = [vuln('CVE-2020-0001', 'a'), vuln('CVE-2020-0002', 'b')];
    const after = [vuln('CVE-2020-0002', 'b'), vuln('CVE-2021-0003', 'c')];
    const changes = diffFindings(before, after);
    expect(changes.map((c) => [c.status, c.key.split('\0')[0]])).toEqual([
      ['new', 'CVE-2021-0003'],
      ['fixed', 'CVE-2020-0001'],
      ['unchanged', 'CVE-2020-0002'],
    ]);
    expect(countChanges(changes)).toEqual({ new: 1, fixed: 1, unchanged: 1 });
  });

  it('treats an upgraded package that is still affected as unchanged and keeps both versions', () => {
    const [change] = diffFindings([vuln('CVE-2020-0001', 'a', '1.0')], [vuln('CVE-2020-0001', 'a', '1.1')]);
    expect(change.status).toBe('unchanged');
    expect(change.before?.component.version).toBe('1.0');
    expect(change.after?.component.version).toBe('1.1');
  });

  it('tells the same CVE in two packages apart', () => {
    const changes = diffFindings([vuln('CVE-2020-0001', 'a')], [vuln('CVE-2020-0001', 'a'), vuln('CVE-2020-0001', 'b')]);
    expect(countChanges(changes)).toEqual({ new: 1, fixed: 0, unchanged: 1 });
  });

  it('keeps the order of each list inside a status and repeats nothing', () => {
    const list = [vuln('CVE-2020-0009', 'z'), vuln('CVE-2020-0001', 'a'), vuln('CVE-2020-0009', 'z')];
    expect(diffFindings([], list).map((c) => c.after?.id)).toEqual(['CVE-2020-0009', 'CVE-2020-0001']);
    expect(diffFindings([], [])).toEqual([]);
  });
});

// Built from pieces so no line looks like a credential to a scanner.
const secret = (rule: string, path: string | null, line: number, snippet = `${'ke'}y=****`, name: string | null = null, source: Secret['source'] = 'file'): Secret => ({
  key: `${rule}:${path}:${line}`,
  source,
  rule,
  title: rule,
  severity: 'high',
  snippet,
  name,
  step: null,
  layer: 0,
  path,
  line,
  presence: 'final',
  sample: false,
});

describe('secrets of two tags', () => {
  it('reports a finding at the same place as the same when only its line moved', () => {
    const changes = diffSecrets([secret('token', 'app/.cfg', 3)], [secret('token', 'app/.cfg', 40)]);
    expect(changes).toHaveLength(1);
    expect(changes[0].status).toBe('same');
    expect(changes[0].after?.line).toBe(40);
  });

  it('splits new and gone, new first', () => {
    const changes = diffSecrets([secret('token', 'a', 1)], [secret('token', 'b', 1)]);
    expect(changes.map((c) => [c.status, c.finding.path])).toEqual([['new', 'b'], ['gone', 'a']]);
    expect(countSecrets(changes)).toEqual({ new: 1, gone: 1, same: 0 });
  });

  it('keeps variables apart by name and a different masked sample as another finding', () => {
    const env = (name: string, snippet: string) => secret('env', null, 0, snippet, name, 'env');
    const changes = diffSecrets([env('DB_PASS', 'a****')], [env('DB_PASS', 'b****'), env('API_KEY', 'a****')]);
    expect(countSecrets(changes)).toEqual({ new: 2, gone: 1, same: 0 });
  });

  it('holds no secret value, only what the findings hold', () => {
    const json = JSON.stringify(diffSecrets([], [secret('token', 'a', 1)]));
    expect(json).not.toMatch(/ghp_|AKIA/);
  });
});
