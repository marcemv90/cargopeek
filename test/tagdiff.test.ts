import { describe, expect, it } from 'vitest';
import { diffText } from '../src/lib/diff';
import { buildHints, diffConfig, diffEnv, envRows, instructionText } from '../src/lib/tagdiff';
import type { Hint } from '../src/lib/tagdiff';

describe('diffConfig', () => {
  it('reports nothing for equal configs, and for unset against empty', () => {
    expect(diffConfig({ Entrypoint: ['/e.sh'], Cmd: ['run'] }, { Entrypoint: ['/e.sh'], Cmd: ['run'] })).toEqual([]);
    expect(diffConfig({ Entrypoint: null, Volumes: {}, WorkingDir: '' }, { Entrypoint: [], WorkingDir: '/' })).toEqual([]);
    expect(diffConfig(undefined, undefined)).toEqual([]);
  });

  it('reports the entrypoint and command with how they were written', () => {
    const out = diffConfig({ Entrypoint: ['/docker-entrypoint.sh'], Cmd: ['mysqld'] }, { Entrypoint: ['/entrypoint.sh'], Cmd: null });
    expect(out).toEqual([
      { key: 'entrypoint', label: 'Entrypoint', status: 'modified', before: '["/docker-entrypoint.sh"]', after: '["/entrypoint.sh"]' },
      { key: 'cmd', label: 'Command', status: 'deleted', before: '["mysqld"]', after: null },
    ]);
  });

  it('reports a user that appears, ports and volumes one by one', () => {
    const out = diffConfig(
      { ExposedPorts: { '3306/tcp': {}, '33060/tcp': {} }, Volumes: { '/var/lib/mysql': {} } },
      { User: 'mysql', ExposedPorts: { '3306/tcp': {} }, Volumes: { '/var/lib/mysql': {}, '/run/secrets': {} } },
    );
    expect(out.map((c) => [c.key, c.status, c.before ?? c.after])).toEqual([
      ['user', 'added', 'mysql'],
      ['port', 'deleted', '33060/tcp'],
      ['volume', 'added', '/run/secrets'],
    ]);
  });

  it('does not count the same healthcheck written in another order', () => {
    const a = { Healthcheck: { Test: ['CMD', 'true'], Interval: 1, Retries: 3 } };
    const b = { Healthcheck: { Retries: 3, Interval: 1, Test: ['CMD', 'true'] } };
    expect(diffConfig(a, b)).toEqual([]);
    expect(diffConfig(a, { Healthcheck: { Test: ['CMD', 'false'], Interval: 1, Retries: 3 } })[0]).toMatchObject({ key: 'healthcheck', status: 'modified' });
    expect(diffConfig(a, {})[0]).toMatchObject({ key: 'healthcheck', status: 'deleted' });
  });

  it('marks build labels as minor and keeps the others', () => {
    const out = diffConfig(
      { Labels: { 'org.opencontainers.image.version': '1', 'com.acme.mode': 'a' } },
      { Labels: { 'org.opencontainers.image.version': '2', 'com.acme.mode': 'b', 'com.acme.new': 'x' } },
    );
    const by = Object.fromEntries(out.map((c) => [c.label, c]));
    expect(by['Label org.opencontainers.image.version'].minor).toBe(true);
    expect(by['Label com.acme.mode'].minor).toBe(false);
    expect(by['Label com.acme.new'].status).toBe('added');
  });

  it('treats the working directory root as unset', () => {
    expect(diffConfig({ WorkingDir: '/' }, { WorkingDir: '' })).toEqual([]);
    expect(diffConfig({ WorkingDir: '/' }, { WorkingDir: '/app' })[0]).toMatchObject({ key: 'workdir', status: 'added', after: '/app' });
  });
});

describe('diffEnv', () => {
  it('lists added, removed and modified variables, sorted', () => {
    const { changes } = diffEnv(['B=1', 'A=1', 'SAME=1'], ['SAME=1', 'C=3', 'A=2']);
    expect(changes.map((c) => [c.name, c.status, c.before, c.after])).toEqual([
      ['A', 'modified', '1', '2'],
      ['B', 'deleted', '1', null],
      ['C', 'added', null, '3'],
    ]);
  });

  it('keeps an empty value apart from a missing variable', () => {
    const { changes } = diffEnv(['A='], ['A=x']);
    expect(changes[0]).toMatchObject({ status: 'modified', before: '', after: 'x' });
    expect(diffEnv(['A='], []).changes[0]).toMatchObject({ status: 'deleted', before: '' });
  });

  it('flags credentials by name, but not a pointer to a file', () => {
    const { changes } = diffEnv(['DB_PASSWORD=x'], ['DB_PASSWORD_FILE=/run/secrets/db', 'API_TOKEN=y']);
    const by = Object.fromEntries(changes.map((c) => [c.name, c.secret]));
    expect(by).toEqual({ DB_PASSWORD: true, DB_PASSWORD_FILE: false, API_TOKEN: true });
  });

  it('does not pair a variable that went away with one that appeared', () => {
    // MYSQL_PASSWORD and MYSQL_PASSWORD_FILE look related, but a name says nothing
    // about what the image does with the value: one is gone, the other is new.
    const { changes } = diffEnv(['MYSQL_ROOT_PASSWORD=changeme', 'KEEP=1'], ['MYSQL_ROOT_PASSWORD_FILE=/run/secrets/root', 'KEEP=1']);
    expect(changes.map((c) => [c.name, c.status])).toEqual([
      ['MYSQL_ROOT_PASSWORD', 'deleted'],
      ['MYSQL_ROOT_PASSWORD_FILE', 'added'],
    ]);
  });
});

describe('buildHints', () => {
  const hintsFor = (a: Parameters<typeof diffConfig>[0], b: Parameters<typeof diffConfig>[1], envA: string[] = [], envB: string[] = []) =>
    buildHints(diffConfig(a, b), diffEnv(envA, envB));

  it('has nothing to say about a build that changes nothing that matters', () => {
    expect(hintsFor({ Entrypoint: ['/e'] }, { Entrypoint: ['/e'] }, ['A=1'], ['A=1'])).toEqual([]);
  });

  it('warns about the entrypoint, the command and the user, naming where to look', () => {
    const hints = hintsFor({ Entrypoint: ['/a'], Cmd: ['x'] }, { Entrypoint: ['/b'], Cmd: ['y'], User: 'app' });
    expect(hints.map((h) => h.title)).toEqual(['The entrypoint changed', 'The default command changed', 'The user changed to app']);
    expect(hints.every((h) => h.severity === 'warning' && h.section === 'config')).toBe(true);
    expect(hints[0].detail).toContain('Kubernetes');
  });

  it('says a variable is gone and another is set, without guessing they are the same', () => {
    const hints = hintsFor({}, {}, ['MYSQL_PASSWORD=x'], ['MYSQL_PASSWORD_FILE=/run/secrets/p']);
    expect(hints.map((h) => [h.severity, h.title])).toEqual([
      ['warning', 'MYSQL_PASSWORD is no longer set'],
      ['info', 'MYSQL_PASSWORD_FILE is now set'],
    ]);
    expect(JSON.stringify(hints)).not.toMatch(/renamed|became|path of a file/);
  });

  it('reports removed variables as a warning and added ones as information', () => {
    const hints = hintsFor({}, {}, ['OLD_FLAG=1'], ['NEW_FLAG=1']);
    const by = Object.fromEntries(hints.map((h) => [h.title, h.severity]));
    expect(by['OLD_FLAG is no longer set']).toBe('warning');
    expect(by['NEW_FLAG is now set']).toBe('info');
  });

  it('reports volumes and ports', () => {
    const hints = hintsFor({ ExposedPorts: { '80/tcp': {} } }, { Volumes: { '/data': {} } });
    expect(hints.map((h) => h.title)).toEqual(['Port 80/tcp is no longer exposed', '/data is now a volume']);
  });
});

// What the hint's diff shows: removed lines with a minus, added with a plus.
const lines = (hint: Hint | undefined): { del: string[]; add: string[] } => {
  const diff = diffText(hint?.diff?.before ?? '', hint?.diff?.after ?? '', 0);
  const pick = (kind: 'del' | 'add') => diff.hunks.flatMap((h) => h.lines.filter((l) => l.kind === kind).map((l) => l.text));
  return { del: pick('del'), add: pick('add') };
};

describe('instructionText', () => {
  it('writes a list one argument per line, so a diff points at the argument', () => {
    expect(instructionText('entrypoint', '["/docker-entrypoint.sh","mysqld","--skip-name-resolve"]'))
      .toBe('ENTRYPOINT\n  "/docker-entrypoint.sh"\n  "mysqld"\n  "--skip-name-resolve"');
    expect(instructionText('cmd', '["x"]')).toBe('CMD\n  "x"');
  });

  it('writes a plain value on one line, an unset one as nothing', () => {
    expect(instructionText('user', 'app')).toBe('USER app');
    expect(instructionText('port', '80/tcp')).toBe('EXPOSE 80/tcp');
    expect(instructionText('workdir', null)).toBe('');
  });

  it('writes a healthcheck with its fields, and keeps text that is not JSON as it is', () => {
    const text = instructionText('healthcheck', '{"Test":["CMD","/hc.sh"],"Interval":30000000000}');
    expect(text.split('\n')[0]).toBe('HEALTHCHECK');
    expect(text).toContain('  "Interval": 30000000000');
    expect(instructionText('entrypoint', 'not json')).toBe('ENTRYPOINT not json');
  });
});

describe('the diff of a hint', () => {
  const hintsFor = (a: Parameters<typeof diffConfig>[0], b: Parameters<typeof diffConfig>[1], envA: string[] = [], envB: string[] = []) =>
    buildHints(diffConfig(a, b), diffEnv(envA, envB));

  it('shows only the argument of the entrypoint and the command that changed', () => {
    const hints = hintsFor({ Entrypoint: ['/e.sh', 'mysqld'], Cmd: ['--a'] }, { Entrypoint: ['/e.sh', 'mariadbd'], Cmd: ['--a', '--b'] });
    expect(lines(hints[0])).toEqual({ del: ['  "mysqld"'], add: ['  "mariadbd"'] });
    expect(lines(hints[1])).toEqual({ del: [], add: ['  "--b"'] });
  });

  it('shows the user, and an unset command against a new one', () => {
    const hints = hintsFor({ User: 'root', Cmd: null }, { User: 'app', Cmd: ['run'] });
    expect(hints.map((h) => lines(h))).toEqual([
      { del: [], add: ['CMD', '  "run"'] },
      { del: ['USER root'], add: ['USER app'] },
    ]);
  });

  it('shows a variable that went away and one that came', () => {
    const hints = hintsFor({}, {}, ['OLD_FLAG=1'], ['NEW_FLAG=2']);
    const by = Object.fromEntries(hints.map((h) => [h.title, lines(h)]));
    expect(by['OLD_FLAG is no longer set']).toEqual({ del: ['OLD_FLAG=1'], add: [] });
    expect(by['NEW_FLAG is now set']).toEqual({ del: [], add: ['NEW_FLAG=2'] });
  });

  it('shows ports, volumes and the healthcheck being removed', () => {
    const hints = hintsFor({ ExposedPorts: { '80/tcp': {} }, Healthcheck: { Test: ['CMD', '/hc.sh'] } }, { Volumes: { '/data': {} } });
    const by = Object.fromEntries(hints.map((h) => [h.title, lines(h)]));
    expect(by['Port 80/tcp is no longer exposed']).toEqual({ del: ['EXPOSE 80/tcp'], add: [] });
    expect(by['/data is now a volume']).toEqual({ del: [], add: ['VOLUME /data'] });
    expect(by['The healthcheck was removed'].del[0]).toBe('HEALTHCHECK');
    expect(by['The healthcheck was removed'].add).toEqual([]);
  });
});

describe('envRows', () => {
  it('has one row per variable, in name order', () => {
    const rows = envRows(diffEnv(
      ['MYSQL_PASSWORD=secret', 'OLD=1', 'KEEP=1', 'CHANGED=a'],
      ['MYSQL_PASSWORD_FILE=/run/secrets/p', 'NEW=1', 'KEEP=1', 'CHANGED=b'],
    ));
    expect(rows.map((r) => [r.name, r.status, r.before, r.after])).toEqual([
      ['CHANGED', 'modified', 'a', 'b'],
      ['MYSQL_PASSWORD', 'deleted', 'secret', null],
      ['MYSQL_PASSWORD_FILE', 'added', null, '/run/secrets/p'],
      ['NEW', 'added', null, '1'],
      ['OLD', 'deleted', '1', null],
    ]);
    expect(rows[1].secret).toBe(true);
  });

  // What a cell marks: the text of the changed segments of one side.
  const marked = (side: { text: string; changed: boolean }[] | undefined) => side?.filter((s) => s.changed).map((s) => s.text);

  it('marks the part of a modified value that changed, on each side', () => {
    const rows = envRows(diffEnv(
      ['DOMIBUS_VERSION=5.2.1-JEE10', 'TOMCAT_VERSION=10.1.52', 'CATALINA_OPTS=-Ddomibus.config.location=/data/tomcat/conf/domibus'],
      ['DOMIBUS_VERSION=5.2.2-JEE10', 'TOMCAT_VERSION=10.1.61', 'CATALINA_OPTS=-Ddomibus.config.location=/data/tomcat/conf/domibus -XX:-UseBASE64Intrinsics'],
    ));
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect([marked(by.DOMIBUS_VERSION.inline?.before), marked(by.DOMIBUS_VERSION.inline?.after)]).toEqual([['1'], ['2']]);
    expect([marked(by.TOMCAT_VERSION.inline?.before), marked(by.TOMCAT_VERSION.inline?.after)]).toEqual([['52'], ['61']]);
    // The option that was added is the only thing marked, once, and nothing is marked before.
    expect(marked(by.CATALINA_OPTS.inline?.before)).toEqual([]);
    expect(marked(by.CATALINA_OPTS.inline?.after)).toEqual([' -XX:-UseBASE64Intrinsics']);
  });

  it('marks nothing for a variable that was added or removed, or whose value is entirely new', () => {
    const rows = envRows(diffEnv(['GONE=a', 'EMPTY=', 'PASSWORD=changeit'], ['NEW=b', 'EMPTY=x', 'PASSWORD=secret-activemq']));
    expect(rows.every((r) => r.inline === null)).toBe(true);
  });
});
