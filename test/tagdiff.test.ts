import { describe, expect, it } from 'vitest';
import { diffText } from '../src/lib/diff';
import { buildHints, diffConfig, diffEnv, envRows, findRenames, instructionText } from '../src/lib/tagdiff';
import type { Hint } from '../src/lib/tagdiff';

const map = (...entries: [string, string][]) => new Map(entries);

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

  it('shows which entries of a list came and went', () => {
    const { changes } = diffEnv(['PATH=/a:/b:/c'], ['PATH=/a:/c:/d']);
    expect(changes[0].list).toEqual({ added: ['/d'], removed: ['/b'] });
  });

  it('flags credentials by name, but not a pointer to a file', () => {
    const { changes } = diffEnv(['DB_PASSWORD=x'], ['DB_PASSWORD_FILE=/run/secrets/db', 'API_TOKEN=y']);
    const by = Object.fromEntries(changes.map((c) => [c.name, c.secret]));
    expect(by).toEqual({ DB_PASSWORD: true, DB_PASSWORD_FILE: false, API_TOKEN: true });
  });

  it('finds the password that became a file, as in the real case', () => {
    const { changes, renames } = diffEnv(
      ['MYSQL_ROOT_PASSWORD=changeme', 'MYSQL_USER=app', 'PATH=/bin'],
      ['MYSQL_ROOT_PASSWORD_FILE=/run/secrets/root', 'MYSQL_USER=app', 'PATH=/bin'],
    );
    expect(changes).toHaveLength(2);
    expect(renames).toEqual([{ from: 'MYSQL_ROOT_PASSWORD', to: 'MYSQL_ROOT_PASSWORD_FILE', reason: 'file', towardsFile: true }]);
  });
});

describe('findRenames', () => {
  it('understands the file suffix both ways and the variants of it', () => {
    expect(findRenames(map(['A_PASSWORD', 'x']), map(['A_PASSWORD_FILE', '/p']))).toEqual([
      { from: 'A_PASSWORD', to: 'A_PASSWORD_FILE', reason: 'file', towardsFile: true },
    ]);
    expect(findRenames(map(['A_PASSWORD__FILE', '/p']), map(['A_PASSWORD', 'x']))).toEqual([
      { from: 'A_PASSWORD__FILE', to: 'A_PASSWORD', reason: 'file', towardsFile: false },
    ]);
    expect(findRenames(map(['A_KEY', 'x']), map(['A_KEY_FILE_PATH', '/p']))[0]).toMatchObject({ reason: 'file' });
  });

  it('uses each name once', () => {
    // one new name, two candidates: only the exact one takes it
    const out = findRenames(map(['DB_PASS', 'x'], ['DB_PASSWORD', 'y']), map(['DB_PASSWORD_FILE', '/p']));
    expect(out).toEqual([{ from: 'DB_PASSWORD', to: 'DB_PASSWORD_FILE', reason: 'file', towardsFile: true }]);
    // two new names for one old: one pair
    expect(findRenames(map(['A_B_C', '1']), map(['A_B_C_D', '1'], ['A_B_C_E', '2']))).toHaveLength(1);
  });

  it('pairs the same value under a name that shares a word', () => {
    const out = findRenames(map(['APP_DATA_DIR', '/var/lib/app']), map(['APP_STATE_DIR', '/var/lib/app']));
    expect(out).toEqual([{ from: 'APP_DATA_DIR', to: 'APP_STATE_DIR', reason: 'value', towardsFile: false }]);
  });

  it('does not pair unrelated variables that share a short value', () => {
    expect(findRenames(map(['ENABLE_A', 'true']), map(['OTHER_B', 'true']))).toEqual([]);
    expect(findRenames(map(['A', '8080']), map(['B', '8080']))).toEqual([]);
  });

  it('pairs a long unique value whatever the names', () => {
    expect(findRenames(map(['OLD', '/opt/app/conf.d']), map(['NEW', '/opt/app/conf.d']))).toHaveLength(1);
    // two removed share the value, so it says nothing
    expect(findRenames(map(['OLD1', '/opt/app/conf.d'], ['OLD2', '/opt/app/conf.d']), map(['NEW', '/opt/app/conf.d']))).toEqual([]);
  });

  it('pairs names that share most of their words', () => {
    const out = findRenames(map(['JAVA_OPTS_EXTRA', '-Xmx1g']), map(['JAVA_OPTS_MORE', '-Xmx2g']));
    expect(out).toEqual([]);
    const out2 = findRenames(map(['SERVER_HTTP_PORT', '80']), map(['SERVER_HTTP_PORT_NUMBER', '8080']));
    expect(out2).toEqual([{ from: 'SERVER_HTTP_PORT', to: 'SERVER_HTTP_PORT_NUMBER', reason: 'name', towardsFile: false }]);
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

  it('says that a password became a file', () => {
    const hints = hintsFor({}, {}, ['MYSQL_PASSWORD=x'], ['MYSQL_PASSWORD_FILE=/run/secrets/p']);
    expect(hints).toHaveLength(1);
    expect(hints[0]).toMatchObject({ severity: 'warning', section: 'env', title: 'MYSQL_PASSWORD became MYSQL_PASSWORD_FILE' });
    expect(hints[0].detail).toContain('path of a file');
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

  it('shows a variable that became a file as the old line and the new one', () => {
    const [hint] = hintsFor({}, {}, ['MYSQL_PASSWORD=x'], ['MYSQL_PASSWORD_FILE=/run/secrets/p']);
    expect(hint.diff).toEqual({ before: 'MYSQL_PASSWORD=x', after: 'MYSQL_PASSWORD_FILE=/run/secrets/p' });
    expect(lines(hint)).toEqual({ del: ['MYSQL_PASSWORD=x'], add: ['MYSQL_PASSWORD_FILE=/run/secrets/p'] });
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
  it('puts a rename on one row, then the rest by name', () => {
    const rows = envRows(diffEnv(
      ['MYSQL_PASSWORD=secret', 'OLD=1', 'KEEP=1', 'CHANGED=a'],
      ['MYSQL_PASSWORD_FILE=/run/secrets/p', 'NEW=1', 'KEEP=1', 'CHANGED=b'],
    ));
    expect(rows.map((r) => [r.name, r.renamedTo, r.status, r.before, r.after])).toEqual([
      ['MYSQL_PASSWORD', 'MYSQL_PASSWORD_FILE', 'renamed', 'secret', '/run/secrets/p'],
      ['CHANGED', null, 'modified', 'a', 'b'],
      ['NEW', null, 'added', null, '1'],
      ['OLD', null, 'deleted', '1', null],
    ]);
    expect(rows[0]).toMatchObject({ reason: 'file', towardsFile: true, secret: true });
  });
});
